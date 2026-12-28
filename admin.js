/* =========================================================================
   Digimarket · Panel de administración
   - Toda edición se aplica por ID (nunca por posición en la tabla).
   - Fotos se optimizan en el navegador y se suben junto con los datos en
     UN SOLO commit atómico (Git Data API): o se publica todo o nada.
   - Antes de publicar se valida y se detecta si alguien más publicó.
   ========================================================================= */
(function () {
  'use strict';
  const { TIENDA, CATEGORIAS, esc, dinero, nombreCategoria } = VJ;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // El catálogo y el panel comparten el validador de acceso de comun.js.
  const ROLES = {
    inventario: { nombre: 'Inventario', tabs: ['productos', 'pedidos', 'descripciones', 'promociones', 'especiales', 'vendedores', 'maestro', 'historial', 'importar', 'conexion'] },
    visuales:   { nombre: 'Visuales', tabs: ['fotos', 'imagenes', 'banners', 'conexion'] }
  };
  // Campos que cada rol puede modificar. Al publicar, SOLO estos campos se
  // mezclan sobre la versión más reciente en GitHub; el resto se respeta.
  const PERMISOS = {
    inventario: { prod: ['codigo', 'producto', 'nombreAlmacen', 'marca', 'categoria', 'modulo', 'unidad', 'unidadAlmacen', 'unidadManual', 'sublinea', 'precio', 'descuento', 'stock', 'descripcion', 'descripcionAlmacen', 'destacado', 'oculto'], promo: ['titulo', 'descripcion', 'etiqueta', 'color', 'desde', 'hasta', 'descuento', 'productos', 'activo'], esp: ['producto', 'descuento', 'descripcion', 'desde', 'hasta', 'activo'], ven: ['nombre', 'maxDescuento', 'sal', 'hash', 'iter', 'activo'], tasa: true, crear: true },
    visuales:   { prod: ['imagen', 'galeria'], promo: ['imagen', 'imagenMovil'], esp: [], ven: [], tasa: false, crear: false }
  };
  const sesion = VJ.almacen('sessionStorage');
  // Al panel solo se entra desde el catálogo con la clave de acceso
  if (sesion.getItem('vj_paso_admin') !== '1') { location.replace('./?admin=1'); return; }
  const local = VJ.almacen('localStorage');
  let ROL = null;
  let saliendo = false;
  const normClave = t => String(t || '').toUpperCase().replace(/\s+/g, '');

  // La clave queda solo en esta pestaña: el conector la pide para entregar el historial
  let claveSesion = sesion.getItem('vj_admin_k') || '';
  $('#formAcceso').addEventListener('submit', async e => {
    e.preventDefault();
    if (!$('#pasoFase').hidden) return;
    const k = normClave($('#clave').value);
    if (await VJ.esClaveAcceso(k)) {
      claveSesion = k; sesion.setItem('vj_admin_k', k);
      $('#errorAcceso').textContent = '';
      $('#pasoClave').hidden = true; $('#pasoFase').hidden = false;
      $('#pasoFase .fase').focus();
    } else { $('#errorAcceso').textContent = 'Clave incorrecta.'; $('#clave').select(); }
  });
  $('#pasoFase').addEventListener('click', e => {
    const b = e.target.closest('[data-fase]'); if (!b || !claveSesion) return;
    sesion.setItem('vj_admin_rol', b.dataset.fase); entrar(b.dataset.fase);
  });
  function entrar(rol) {
    ROL = rol; document.body.dataset.rol = rol;
    $('#acceso').hidden = true; $('#acceso').style.display = 'none'; $('#panel').hidden = false;
    $('#rolActual').textContent = 'Fase: ' + ROLES[rol].nombre;
    $$('.pestana').forEach(b => { b.hidden = !ROLES[rol].tabs.includes(b.dataset.tab); });
    activarTab(ROLES[rol].tabs[0]);
    iniciar();
  }

  /* ---------- Estado ---------- */
  let inv = [];
  const porId = new Map();
  let promos = [];
  let especiales = [], vendedores = [];
  let tasa = null;
  let idxPromos = new Map();
  const snap = { prod: '', promo: '', esp: '[]\n', ven: '[]\n', tasa: '' };          // texto publicado/cargado
  const shaBase = { prod: null, promo: null, esp: null, ven: null, tasa: null };    // sha git de lo cargado
  let refsBase = new Set();                       // rutas de imágenes al cargar
  const pendientes = new Map();                   // ruta → { blob, url }
  const vistasLocales = new Map();                // ruta publicada → objectURL (para verlas mientras Pages despliega)
  const nuevos = new Set(), editados = new Set();
  let origen = 'sitio';
  const seleccion = new Set();
  const vista = { q: '', cat: '', marca: '', modulo: '', rapido: '', orden: 'producto-asc', pag: 1 };
  const POR_PAGINA = 50;
  let iniciado = false;

  const claveBorrador = () => 'vj_borrador_' + ROL;
  const rutaRepo = archivo => { const c = cfg().carpeta.replace(/^\/+|\/+$/g, ''); return c ? c + '/' + archivo : archivo; };

  /* ---------- Serialización estable ---------- */
  const ORDEN_CAMPOS = ['id', 'codigo', 'producto', 'nombreAlmacen', 'marca', 'categoria', 'modulo', 'unidad', 'unidadAlmacen', 'unidadManual', 'sublinea', 'precio', 'descuento', 'stock', 'imagen', 'galeria', 'descripcion', 'descripcionAlmacen', 'destacado', 'oculto'];
  function serializarProductos(lista) {
    return JSON.stringify(lista.map(p => { const o = {}; for (const k of ORDEN_CAMPOS) o[k] = p[k]; return o; }), null, 1) + '\n';
  }
  function serializarPromos(lista, productos = inv) {
    const validos = new Set(productos.map(p => p.id));
    return JSON.stringify(lista.map(p => ({ ...p, productos: p.productos.filter(id => validos.has(id)) })), null, 1) + '\n';
  }
  const ORDEN_ESP = ['id', 'producto', 'descuento', 'descripcion', 'desde', 'hasta', 'activo'];
  const ORDEN_VEN = ['id', 'nombre', 'maxDescuento', 'sal', 'hash', 'iter', 'activo'];
  const ordenar = (o, campos) => { const r = {}; for (const k of campos) r[k] = o[k]; return r; };
  function serializarEspeciales(lista, productos = inv) {
    const validos = new Set(productos.map(p => p.id));
    return JSON.stringify(lista.filter(e => validos.has(e.producto)).map(e => ordenar(e, ORDEN_ESP)), null, 1) + '\n';
  }
  const serializarTasa = t => t ? JSON.stringify({ tasa: t.tasa, fecha: t.fecha, actualizado: t.actualizado, fuente: t.fuente, historial: t.historial || [] }, null, 1) + '\n' : '';
  const serializarVendedores = lista => JSON.stringify(lista.map(v => ordenar(v, ORDEN_VEN)), null, 1) + '\n';
  function reindexar() {
    porId.clear(); for (const p of inv) porId.set(p.id, p);
    idxPromos = VJ.indicePromos([...promos, ...VJ.especialesComoPromos(especiales)]);
  }
  function idUnico(base, lista) {
    const b = (VJ.normTexto(base).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'item').slice(0, 30);
    let id = b, n = 2; while (lista.some(x => x.id === id)) id = b + '-' + (n++); return id;
  }
  const siguienteId = () => inv.reduce((m, p) => Math.max(m, p.id), 0) + 1;
  function refsImagenes(listaProd = inv, listaPromos = promos) {
    const s = new Set();
    const esLocal = u => u && !/^https?:/i.test(u) && !/^(blob|data):/i.test(u);
    for (const p of listaProd) { if (esLocal(p.imagen)) s.add(p.imagen); for (const g of p.galeria) if (esLocal(g)) s.add(g); }
    for (const p of listaPromos) { if (esLocal(p.imagen)) s.add(p.imagen); if (esLocal(p.imagenMovil)) s.add(p.imagenMovil); }
    return s;
  }
  const srcVista = ruta => {
    if (!ruta) return '';
    if (pendientes.has(ruta)) return pendientes.get(ruta).url;
    if (vistasLocales.has(ruta)) return vistasLocales.get(ruta);
    return VJ.urlSegura(ruta);
  };

  /* ---------- Configuración GitHub ---------- */
  function cfg() {
    let c = {};
    try { c = JSON.parse(local.getItem('vj_cfg') || '{}'); } catch (e) {}
    const token = sesion.getItem('vj_token') || local.getItem('vj_token') || '';
    // Autodetección para sitios publicados en USUARIO.github.io/REPO/
    if (!c.owner && /\.github\.io$/i.test(location.hostname)) {
      c.owner = location.hostname.split('.')[0];
      const seg = location.pathname.split('/').filter(Boolean)[0];
      c.repo = seg && !/\.html?$/i.test(seg) ? seg : location.hostname;
    }
    return { owner: c.owner || '', repo: c.repo || '', branch: c.branch || 'main', carpeta: c.carpeta || '', token };
  }
  const hayConexion = () => { const c = cfg(); return !!(c.owner && c.repo && c.token); };

  async function gh(ruta, opciones = {}) {
    const c = cfg();
    const r = await fetch(`https://api.github.com/repos/${encodeURIComponent(c.owner)}/${encodeURIComponent(c.repo)}${ruta}`, {
      ...opciones,
      headers: { Authorization: `Bearer ${c.token}`, Accept: opciones.raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(opciones.body ? { 'Content-Type': 'application/json' } : {}) }
    });
    if (!r.ok) {
      let msg = ''; try { msg = (await r.json()).message || ''; } catch (e) {}
      const err = new Error(traducirErrorGH(r.status, msg)); err.status = r.status; throw err;
    }
    return opciones.raw ? r.text() : r.json();
  }
  function traducirErrorGH(status, msg) {
    if (status === 401) return 'El token no es válido o expiró (401).';
    if (status === 403) return 'El token no tiene permiso de escritura sobre este repositorio (403). ' + msg;
    if (status === 404) return 'No se encontró el repositorio, la rama o el archivo (404). Revisa usuario, repositorio y rama.';
    if (status === 409) return 'El repositorio está vacío o en conflicto (409).';
    if (status === 422) return 'GitHub rechazó el cambio (422): ' + msg;
    return `GitHub respondió ${status}${msg ? ': ' + msg : ''}`;
  }

  /* ---------- Carga ---------- */
  async function textoDesdeSitio(archivo) {
    const r = await fetch(archivo + '?v=' + Date.now(), { cache: 'no-store' });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(archivo + ' respondió ' + r.status);
    return r.text();
  }
  async function textoDesdeGH(archivo) {
    try { return await gh(`/contents/${rutaRepo(archivo).split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(cfg().branch)}`, { raw: true }); }
    catch (e) { if (e.status === 404) return null; throw e; }
  }
  async function cargar(desdeGH) {
    const leer = desdeGH ? textoDesdeGH : textoDesdeSitio;
    const [tp, tpr, tes, tve, tta] = await Promise.all([leer(TIENDA.archivoProductos), leer(TIENDA.archivoPromociones), leer(TIENDA.archivoEspeciales), leer(TIENDA.archivoVendedores), leer(TIENDA.archivoTasa)]);
    if (tp == null) throw new Error('No existe ' + TIENDA.archivoProductos);
    const { productos, reparados } = VJ.normalizarInventario(JSON.parse(tp));
    inv = productos;
    promos = tpr ? VJ.normalizarPromociones(JSON.parse(tpr)) : [];
    especiales = tes ? VJ.normalizarEspeciales(JSON.parse(tes)) : [];
    vendedores = tve ? VJ.normalizarVendedores(JSON.parse(tve)) : [];
    tasa = tta ? VJ.normalizarTasa(JSON.parse(tta)) : null;
    reindexar();
    shaBase.prod = await VJ.shaGitBlob(tp);
    shaBase.promo = tpr ? await VJ.shaGitBlob(tpr) : null;
    shaBase.esp = tes ? await VJ.shaGitBlob(tes) : null;
    shaBase.ven = tve ? await VJ.shaGitBlob(tve) : null;
    shaBase.tasa = tta ? await VJ.shaGitBlob(tta) : null;
    snap.prod = serializarProductos(inv);
    snap.promo = serializarPromos(promos);
    snap.esp = serializarEspeciales(especiales);
    snap.ven = serializarVendedores(vendedores);
    snap.tasa = serializarTasa(tasa);
    refsBase = refsImagenes();
    nuevos.clear(); editados.clear(); seleccion.clear();
    origen = desdeGH ? 'github' : 'sitio';
    if (reparados.length) aviso(`Se repararon ${reparados.length} ID duplicados o faltantes. Publica para guardar la corrección.`, 6000);
  }

  /* ---------- Cambios sin publicar ---------- */
  function estadoCambios() {
    const prod = serializarProductos(inv) !== snap.prod;
    const promo = serializarPromos(promos) !== snap.promo;
    const esp = serializarEspeciales(especiales) !== snap.esp;
    const ven = serializarVendedores(vendedores) !== snap.ven;
    const tas = serializarTasa(tasa) !== snap.tasa;
    const fotos = [...pendientes.keys()].filter(r => refsImagenes().has(r)).length;
    return { prod, promo, esp, ven, tasa: tas, fotos, sucio: prod || promo || esp || ven || tas || fotos > 0 };
  }
  const marcarCambios = VJ.debounce(() => {
    const e = estadoCambios();
    const el = $('#estadoCambios');
    const partes = [];
    if (e.prod) partes.push('productos');
    if (e.promo) partes.push('promociones');
    if (e.esp) partes.push('descuentos especiales');
    if (e.ven) partes.push('vendedores');
    if (e.tasa) partes.push('tasa BCV');
    if (e.fotos) partes.push(`${e.fotos} foto${e.fotos === 1 ? '' : 's'}`);
    el.textContent = e.sucio ? 'Sin publicar: ' + partes.join(', ') : (origen === 'github' ? 'Al día con GitHub' : 'Sin cambios');
    el.classList.toggle('sucio', e.sucio);
    $('#btnDeshacer').hidden = !e.sucio;
    guardarBorrador(e.sucio);
  }, 120);

  // Borrador local para no perder trabajo si se cierra la pestaña
  function guardarBorrador(sucio) {
    try {
      if (!sucio) { local.removeItem(claveBorrador()); return; }
      const limpiar = u => pendientes.has(u) ? '' : u;
      local.setItem(claveBorrador(), JSON.stringify({
        fecha: Date.now(), base: shaBase,
        productos: inv.map(p => ({ ...p, imagen: limpiar(p.imagen), galeria: p.galeria.filter(g => !pendientes.has(g)) })),
        promociones: promos.map(p => ({ ...p, imagen: limpiar(p.imagen), imagenMovil: limpiar(p.imagenMovil) })),
        especiales, vendedores, tasa,
        fotosPerdidas: pendientes.size
      }));
    } catch (e) { /* cuota llena: se ignora */ }
  }
  function ofrecerBorrador() {
    let b = null; try { b = JSON.parse(local.getItem(claveBorrador()) || 'null'); } catch (e) {}
    if (!b) return;
    const caja = $('#avisoBorrador');
    const mismaBase = b.base && b.base.prod === shaBase.prod;
    caja.innerHTML = `<span>Tienes cambios sin publicar del ${esc(new Date(b.fecha).toLocaleString('es-VE'))}.${mismaBase ? '' : ' <strong>Ojo: los datos publicados cambiaron desde entonces.</strong>'}${b.fotosPerdidas ? ' Las fotos nuevas de ese borrador deben volver a subirse.' : ''}</span>
      <button class="btn btn-mini btn-azul" id="recuperarBorrador">Recuperar</button><button class="btn btn-mini" id="descartarBorrador">Descartar</button>`;
    caja.hidden = false;
    $('#recuperarBorrador').onclick = () => {
      inv = VJ.normalizarInventario(b.productos).productos; promos = VJ.normalizarPromociones(b.promociones);
      if (Array.isArray(b.especiales)) especiales = VJ.normalizarEspeciales(b.especiales);
      if (Array.isArray(b.vendedores)) vendedores = VJ.normalizarVendedores(b.vendedores);
      if (b.tasa) tasa = VJ.normalizarTasa(b.tasa);
      reindexar(); caja.hidden = true; renderTodo(); marcarCambios(); aviso('Borrador recuperado. Revisa y publica.');
    };
    $('#descartarBorrador').onclick = () => { local.removeItem(claveBorrador()); caja.hidden = true; };
  }

  /* ---------- Avisos ---------- */
  let tAviso;
  function aviso(t, ms = 3200) { const a = $('#avisoFlotante'); a.textContent = t; a.classList.add('visible'); clearTimeout(tAviso); tAviso = setTimeout(() => a.classList.remove('visible'), ms); }

  /* ---------- Hojas ---------- */
  function abrirHoja(sel) {
    $$('.hoja.abierta').forEach(h => h.classList.remove('abierta'));
    $(sel).classList.add('abierta'); $('#velo').classList.add('abierto'); document.body.style.overflow = 'hidden';
  }
  function cerrarHojas() {
    $$('.hoja.abierta').forEach(h => h.classList.remove('abierta')); $('#velo').classList.remove('abierto'); document.body.style.overflow = '';
    edicion = null; edicionPromo = null; edEsp = null; edVen = null;
  }

  /* =======================================================================
     IMÁGENES: optimización en el navegador
     ======================================================================= */
  async function cargarBitmap(file) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) {
      const url = URL.createObjectURL(file);
      try { const img = new Image(); img.src = url; await img.decode(); return img; }
      finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
    }
  }
  async function optimizarImagen(file, maxAncho, maxAlto, fondoBlanco) {
    if (!/^image\//.test(file.type)) throw new Error('El archivo no es una imagen');
    const bmp = await cargarBitmap(file);
    const w0 = bmp.width, h0 = bmp.height;
    const escala = Math.min(1, maxAncho / w0, maxAlto / h0);
    const w = Math.max(1, Math.round(w0 * escala)), h = Math.max(1, Math.round(h0 * escala));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (fondoBlanco) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    if (bmp.close) bmp.close();
    let blob = await new Promise(r => c.toBlob(r, 'image/webp', 0.82));
    let ext = 'webp';
    if (!blob || blob.type !== 'image/webp') {
      if (!fondoBlanco) { const c2 = document.createElement('canvas'); c2.width = w; c2.height = h; const x = c2.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(c, 0, 0); blob = await new Promise(r => c2.toBlob(r, 'image/jpeg', 0.85)); }
      else blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85));
      ext = 'jpg';
    }
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const digest = await crypto.subtle.digest('SHA-1', bytes);
    const huella = [...new Uint8Array(digest)].slice(0, 5).map(b => b.toString(16).padStart(2, '0')).join('');
    return { blob, ext, huella, ancho: w, alto: h };
  }
  // Devuelve la ruta (pendiente de publicar) de una foto de producto
  async function prepararFotoProducto(id, file) {
    const r = await optimizarImagen(file, 900, 900, true);
    const ruta = `${TIENDA.carpetaImgProductos}/${id}-${r.huella}.${r.ext}`;
    if (!pendientes.has(ruta)) pendientes.set(ruta, { blob: r.blob, url: URL.createObjectURL(r.blob) });
    return ruta;
  }
  async function prepararFotoPromo(promoId, file, movil) {
    const r = movil ? await optimizarImagen(file, 1080, 1080, true) : await optimizarImagen(file, 1920, 700, true);
    const ruta = `${TIENDA.carpetaImgPromos}/${promoId}${movil ? '-movil' : ''}-${r.huella}.${r.ext}`;
    if (!pendientes.has(ruta)) pendientes.set(ruta, { blob: r.blob, url: URL.createObjectURL(r.blob) });
    return ruta;
  }

  /* =======================================================================
     PRODUCTOS: tabla
     ======================================================================= */
  const ICONOS = {
    foto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2"/><path d="m21 16-5-5-8 8"/></svg>',
    editar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    borrar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>'
  };

  function problemas(p) {
    const lista = [];
    if (!(p.precio > 0)) lista.push('precio en 0');
    if (p.codigo && codigosDuplicados().has(VJ.claveCodigo(p.codigo))) lista.push('código repetido');
    if (firmasDuplicadas().has(VJ.firmaProducto(p))) lista.push('nombre y marca repetidos');
    if (p.descuento >= 70) lista.push('descuento muy alto');
    return lista;
  }
  let _cacheCod = null, _cacheFirma = null;
  function invalidarCaches() { _cacheCod = null; _cacheFirma = null; }
  function codigosDuplicados() {
    if (_cacheCod) return _cacheCod;
    const vistos = new Map(); for (const p of inv) if (p.codigo) { const k = VJ.claveModuloCodigo(p.modulo, p.codigo); vistos.set(k, (vistos.get(k) || 0) + 1); }
    return (_cacheCod = new Set([...vistos].filter(([, n]) => n > 1).map(([k]) => k)));
  }
  function firmasDuplicadas() {
    if (_cacheFirma) return _cacheFirma;
    const vistos = new Map(); for (const p of inv) { const k = VJ.firmaProducto(p); vistos.set(k, (vistos.get(k) || 0) + 1); }
    return (_cacheFirma = new Set([...vistos].filter(([, n]) => n > 1).map(([k]) => k)));
  }

  function filtrarAdmin() {
    const terms = VJ.terminosBusqueda(vista.q);
    const r = vista.rapido;
    let lista = inv.filter(p => {
      if (terms.length) {
        const t = VJ.normTexto(`${p.id} ${p.codigo} ${p.producto} ${p.nombreAlmacen || ''} ${p.marca} ${p.modulo}`);
        if (!terms.every(w => t.includes(w))) return false;
      }
      if (vista.cat && p.categoria !== vista.cat) return false;
      if (vista.marca && p.marca !== vista.marca) return false;
      if (vista.modulo && p.modulo !== vista.modulo) return false;
      if (r === 'ocultos' && !p.oculto) return false;
      if (r === 'visibles' && p.oculto) return false;
      if (r === 'sin-imagen' && p.imagen) return false;
      if (r === 'con-descuento' && !(VJ.precioFinal(p, idxPromos).descuento > 0)) return false;
      if (r === 'stock-bajo' && !(p.stock > 0 && p.stock < TIENDA.stockBajo)) return false;
      if (r === 'agotados' && p.stock > 0) return false;
      if (r === 'destacados' && !p.destacado) return false;
      if (r === 'sin-codigo' && p.codigo) return false;
      if (r === 'sin-unidad' && p.unidad) return false;
      if (r === 'precio-cero' && p.precio > 0) return false;
      if (r === 'problemas' && !problemas(p).length) return false;
      return true;
    });
    const [campo, dir] = vista.orden.split('-');
    const s = dir === 'desc' ? -1 : 1;
    lista.sort((a, b) => {
      let va = a[campo], vb = b[campo];
      if (campo === 'descuento') { va = VJ.precioFinal(a, idxPromos).descuento; vb = VJ.precioFinal(b, idxPromos).descuento; }
      if (typeof va === 'string') return s * va.localeCompare(vb, 'es') || a.id - b.id;
      return s * (va - vb) || a.producto.localeCompare(b.producto, 'es');
    });
    return lista;
  }

  function opcionesCategoria(sel) { return CATEGORIAS.map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(c.nombre)}</option>`).join(''); }

  function filaHTML(p) {
    const pr = VJ.precioFinal(p, idxPromos);
    const probs = problemas(p);
    const codDup = p.codigo && codigosDuplicados().has(VJ.claveModuloCodigo(p.modulo, p.codigo));
    const src = srcVista(p.imagen);
    const clases = ['fila'];
    if (p.stock < TIENDA.stockBajo) clases.push('bajo');
    if (seleccion.has(p.id)) clases.push('sel');
    if (nuevos.has(p.id)) clases.push('nuevo'); else if (editados.has(p.id)) clases.push('editado');
    return `<div class="${clases.join(' ')}" role="row" data-id="${p.id}">
      <span class="c-sel"><input type="checkbox" data-sel ${seleccion.has(p.id) ? 'checked' : ''} aria-label="Seleccionar ${esc(p.producto)}"></span>
      <span class="c-img"><span class="thumb ${src ? 'tiene' : ''}" title="Las fotos las carga la fase Visuales">${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : ICONOS.foto}</span></span>
      <span class="c-cod" data-etq="Código"><input type="text" data-campo="codigo" value="${esc(p.codigo)}" placeholder="—" class="${codDup ? 'error' : ''}" title="${codDup ? 'Este código está repetido en otro producto' : ''}" autocapitalize="characters" spellcheck="false"><small>ID ${p.id}</small></span>
      <span class="c-nom" data-etq="Producto"><input type="text" data-campo="producto" aria-label="Nombre comercial" value="${esc(p.producto)}"><small>Unidad de venta: ${esc(VJ.nombreUnidad(p.unidad) || 'Por confirmar')}</small>
        <label class="visibilidad${p.oculto ? ' oculto' : ''}"><input type="checkbox" data-campo="oculto" ${p.oculto ? 'checked' : ''} aria-label="Ocultar del catálogo: ${esc(p.producto)}">Ocultar del catálogo</label>
        ${probs.length ? `<small class="marca-problema">⚠ ${esc(probs.join(' · '))}</small>` : ''}</span>
      <span class="c-mar" data-etq="Marca"><input type="text" data-campo="marca" value="${esc(p.marca)}" list="listaMarcas"></span>
      <span class="c-cat" data-etq="Categoría"><select data-campo="categoria">${opcionesCategoria(p.categoria)}</select></span>
      <span class="c-pre num" data-etq="Precio $"><input type="text" class="num ${p.precio > 0 ? '' : 'error'}" data-campo="precio" value="${p.precio.toFixed(2)}" inputmode="decimal"></span>
      <span class="c-des num" data-etq="Desc. %"><input type="text" class="num" data-campo="descuento" value="${p.descuento || ''}" placeholder="0" inputmode="decimal"></span>
      <span class="c-fin ${pr.descuento ? 'desc' : ''}" data-etq="Final">${dinero(pr.final)}${pr.fuente === 'promo' ? `<small>promo -${pr.descuento}%</small>` : (pr.descuento ? `<small>-${pr.descuento}%</small>` : '')}${tasa ? `<small>${VJ.dineroBs(VJ.bolivares(pr.final, tasa.tasa))}</small>` : ''}</span>
      <span class="c-sto num" data-etq="Stock"><input type="text" class="num" data-campo="stock" value="${p.stock}" inputmode="numeric"></span>
      <span class="c-dst" data-etq="Destacado"><input type="checkbox" data-campo="destacado" ${p.destacado ? 'checked' : ''} aria-label="Destacado"></span>
      <span class="c-acc"><button class="icono" data-editar title="Editar detalle y fotos" aria-label="Editar">${ICONOS.editar}</button><button class="icono borrar" data-borrar title="Eliminar" aria-label="Eliminar">${ICONOS.borrar}</button></span>
    </div>`;
  }

  function renderKPIs() {
    const sinImg = inv.filter(p => !p.imagen).length;
    const conDesc = inv.filter(p => VJ.precioFinal(p, idxPromos).descuento > 0).length;
    const bajo = inv.filter(p => p.stock > 0 && p.stock < TIENDA.stockBajo).length;
    const agot = inv.filter(p => p.stock <= 0).length;
    const prob = inv.filter(p => problemas(p).length).length;
    const ocultos = inv.filter(p => p.oculto).length;
    const k = [['', inv.length, 'Productos'], ['ocultos', ocultos, 'Ocultos del catálogo'], ['sin-imagen', sinImg, 'Sin foto'], ['con-descuento', conDesc, 'Con descuento'], ['stock-bajo', bajo, 'Stock bajo'], ['agotados', agot, 'Agotados'], ['problemas', prob, 'Con problemas']];
    $('#kpis').innerHTML = k.map(([f, n, t]) => `<button class="kpi ${f === 'problemas' && n ? 'alerta' : ''}" data-rapido="${f}" aria-pressed="${vista.rapido === f}"><b>${n.toLocaleString('es-VE')}</b><span>${t}</span></button>`).join('');
  }
  function renderSelectsFiltro() {
    const marcas = [...new Set(inv.map(p => p.marca))].sort((a, b) => a.localeCompare(b, 'es'));
    const modulos = [...new Set(inv.map(p => p.modulo).filter(Boolean))].sort();
    $('#fCategoria').innerHTML = '<option value="">Todas las categorías</option>' + CATEGORIAS.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
    $('#fMarca').innerHTML = '<option value="">Todas las marcas</option>' + marcas.map(m => `<option value="${esc(m)}">${esc(m || '(sin marca)')}</option>`).join('');
    $('#fModulo').innerHTML = '<option value="">Todos los módulos</option>' + modulos.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
    $('#fCategoria').value = vista.cat; $('#fMarca').value = vista.marca; $('#fModulo').value = vista.modulo;
    let dl = $('#listaMarcas'); if (!dl) { dl = document.createElement('datalist'); dl.id = 'listaMarcas'; document.body.appendChild(dl); }
    dl.innerHTML = marcas.map(m => `<option value="${esc(m)}">`).join('');
    $('#loteCat').innerHTML = opcionesCategoria('');
    $('#ffCategoria').innerHTML = '<option value="">Todas las categorías</option>' + CATEGORIAS.map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join(''); $('#ffCategoria').value = vistaF.cat;
    $('#lotePromo').innerHTML = promos.length ? promos.map(p => `<option value="${esc(p.id)}">${esc(p.titulo || p.id)}</option>`).join('') : '<option value="">(sin promociones)</option>';
  }
  function renderTabla() {
    const lista = filtrarAdmin();
    const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA));
    vista.pag = Math.min(vista.pag, paginas);
    const ini = (vista.pag - 1) * POR_PAGINA;
    const pagina = lista.slice(ini, ini + POR_PAGINA);
    $('#filasProductos').innerHTML = pagina.length ? pagina.map(filaHTML).join('') : '<div class="vacio-adm" style="margin:12px">No hay productos con estos filtros.</div>';
    $('#infoTabla').textContent = lista.length ? `${ini + 1}–${ini + pagina.length} de ${lista.length.toLocaleString('es-VE')} (${inv.length.toLocaleString('es-VE')} en total)` : '';
    $('#selTodos').checked = pagina.length > 0 && pagina.every(p => seleccion.has(p.id));
    const nav = $('#pagProductos');
    if (paginas <= 1) nav.innerHTML = '';
    else {
      const p = vista.pag, nums = [...new Set([1, p - 1, p, p + 1, paginas])].filter(n => n >= 1 && n <= paginas).sort((a, b) => a - b);
      let h = `<button data-pagp="${p - 1}" ${p <= 1 ? 'disabled' : ''}>‹</button>`, prev = 0;
      for (const n of nums) { if (n - prev > 1) h += '<span class="puntos">…</span>'; h += `<button data-pagp="${n}" ${n === p ? 'aria-current="page"' : ''}>${n}</button>`; prev = n; }
      nav.innerHTML = h + `<button data-pagp="${p + 1}" ${p >= paginas ? 'disabled' : ''}>›</button>`;
    }
    renderLote();
  }
  function renderLote() {
    const b = $('#barraLote'); b.hidden = !seleccion.size;
    $('#numSel').textContent = `${seleccion.size} seleccionado${seleccion.size === 1 ? '' : 's'}`;
  }
  function renderTodo() { invalidarCaches(); renderKPIs(); renderSelectsFiltro(); renderTabla(); renderDescripciones(); renderPromos(); renderEspecialesAdmin(); renderVendedoresAdmin(); pintarBotonTasa(); renderFotos(); renderBanners(); }
  function refrescarFila(id) {
    const el = $(`#filasProductos .fila[data-id="${id}"]`); const p = porId.get(id);
    if (el && p) { const tmp = document.createElement('div'); tmp.innerHTML = filaHTML(p); el.replaceWith(tmp.firstElementChild); }
  }

  // Edición en línea: el valor se aplica al producto cuyo ID está en la fila.
  function aplicarCampo(id, campo, valor, input) {
    const p = porId.get(id); if (!p) return;
    let ok = true;
    switch (campo) {
      case 'producto': {
        const v = String(valor).replace(/\s+/g, ' ').trim();
        if (!v) { ok = false; aviso('El nombre del producto no puede quedar vacío.'); input.value = p.producto; break; }
        Object.assign(p, nombresProducto(p.nombreAlmacen || p.producto, v)); break;
      }
      case 'marca': p.marca = String(valor).replace(/\s+/g, ' ').trim(); break;
      case 'codigo': p.codigo = String(valor).trim(); break;
      case 'categoria': p.categoria = valor; break;
      case 'precio': {
        const n = VJ.parseNumero(valor);
        if (isNaN(n) || n < 0) { ok = false; aviso('Precio no válido. Usa números, por ejemplo 2,50 o 2.50'); input.value = p.precio.toFixed(2); break; }
        if (p.precio > 0 && (n > p.precio * 5 || n < p.precio / 5) && !confirm(`El precio de “${p.producto}” cambia de ${dinero(p.precio)} a ${dinero(n)}. ¿Es correcto?`)) { input.value = p.precio.toFixed(2); ok = false; break; }
        p.precio = Math.round(n * 100) / 100; break;
      }
      case 'descuento': {
        const n = valor === '' ? 0 : VJ.parsePorcentaje(valor);
        if (isNaN(n) || n < 0 || n > 90) { ok = false; aviso('El descuento debe estar entre 0 y 90 %.'); input.value = p.descuento || ''; break; }
        p.descuento = VJ.limitarDescuento(n); break;
      }
      case 'stock': {
        const n = VJ.parseNumero(valor);
        if (isNaN(n) || n < 0) { ok = false; aviso('Cantidad no válida.'); input.value = p.stock; break; }
        p.stock = Math.floor(n); break;
      }
      case 'oculto': p.oculto = valor || undefined; break;
      case 'destacado': p.destacado = !!valor; break;
    }
    if (ok) {
      if (!nuevos.has(id)) editados.add(id);
      invalidarCaches();
      if (campo === 'oculto') {
        if (['ocultos', 'visibles'].includes(vista.rapido)) {
          seleccion.delete(id);
          renderTabla();
        } else {
          const label = input.closest('.visibilidad');
          label.classList.toggle('oculto', !!p.oculto);
          input.closest('.fila').classList.add('editado');
        }
        aviso(p.oculto ? 'Se ocultará al publicar los cambios.' : 'Volverá a mostrarse al publicar los cambios.');
      } else if (campo === 'codigo' || campo === 'marca') {
        // los duplicados pueden afectar a otras filas visibles
        $$('#filasProductos .fila[data-id]').forEach(f => refrescarFila(Number(f.dataset.id)));
      } else refrescarFila(id);
      renderKPIs(); marcarCambios();
    }
  }

  // El servidor registra «producto» en la orden. El nombre del almacén permite
  // emparejar el próximo Excel y conservar la identidad de la ficha y su carrito.
  function nombresProducto(almacen, comercial) {
    return comercial && comercial !== almacen
      ? { producto: comercial, nombreAlmacen: almacen }
      : { producto: almacen, nombreAlmacen: undefined };
  }

  /* ---------- Descripciones del inventario y del catálogo ---------- */
  let paginaDescripciones = 1;
  const descripcionPersonalizada = p => !!p.descripcion && p.descripcion !== p.descripcionAlmacen;
  const textosPersonalizados = p => !!p.nombreAlmacen || descripcionPersonalizada(p);

  function renderDescripciones() {
    if (ROL !== 'inventario' || $('#tab-descripciones').hidden) return;
    const filtro = $('#filtroDescripcion').value;
    const palabras = VJ.terminosBusqueda($('#buscarDescripcion').value);
    const lista = inv.filter(p => {
      if (filtro === 'editados' && !textosPersonalizados(p)) return false;
      if (filtro === 'pendientes' && p.descripcion) return false;
      if (filtro === 'ocultos' && !p.oculto) return false;
      if (!palabras.length) return true;
      const texto = VJ.normTexto([p.id, p.modulo, p.codigo, p.marca, p.producto, p.nombreAlmacen, p.descripcionAlmacen, p.descripcion].join(' '));
      return palabras.every(palabra => texto.includes(palabra));
    });
    const tamano = 20, paginas = Math.max(1, Math.ceil(lista.length / tamano));
    paginaDescripciones = Math.max(1, Math.min(paginaDescripciones, paginas));
    const ini = (paginaDescripciones - 1) * tamano, pagina = lista.slice(ini, ini + tamano);
    $('#infoDescripciones').textContent = lista.length
      ? `${ini + 1}–${ini + pagina.length} de ${lista.length} productos` : 'Sin coincidencias';
    $('#descAnterior').disabled = paginaDescripciones === 1;
    $('#descSiguiente').disabled = paginaDescripciones === paginas;
    $('#listaDescripciones').innerHTML = pagina.map(p => {
      const almacen = p.nombreAlmacen || p.producto;
      const referencia = ['ID ' + p.id, p.modulo, p.codigo && 'Cód. ' + p.codigo, p.marca, p.oculto && 'Oculto'].filter(Boolean).join(' · ');
      return `<article class="ficha-descripcion" data-id="${p.id}">
        <div class="origen-descripcion">
          <small>Inventario · ${esc(referencia)}</small>
          <strong>${esc(almacen)}</strong>
          ${p.descripcionAlmacen ? `<p>${esc(p.descripcionAlmacen)}</p>` : ''}
          <button type="button" class="btn btn-mini" data-restaurar-textos ${textosPersonalizados(p) ? '' : 'hidden'}>Usar textos del inventario</button>
        </div>
        <label class="campo"><span>Nombre en el catálogo</span>
          <input type="text" data-comercial value="${esc(p.nombreAlmacen ? p.producto : '')}" placeholder="${esc(almacen)}">
          <small class="ayuda">En blanco se usa el nombre del inventario.</small>
        </label>
        <label class="campo"><span>Descripción para el cliente</span>
          <textarea rows="3" data-descripcion placeholder="${esc(p.descripcionAlmacen || 'Añade detalles del producto')}">${esc(descripcionPersonalizada(p) ? p.descripcion : '')}</textarea>
        </label>
      </article>`;
    }).join('');
  }

  function editarTextos(ficha, restaurar) {
    const p = porId.get(Number(ficha.dataset.id));
    if (!p || ROL !== 'inventario') return;
    const nombre = $('[data-comercial]', ficha), detalle = $('[data-descripcion]', ficha);
    if (restaurar) { nombre.value = ''; detalle.value = ''; nombre.focus(); }
    Object.assign(p, nombresProducto(p.nombreAlmacen || p.producto, nombre.value.replace(/\s+/g, ' ').trim()));
    p.descripcion = detalle.value.trim() || p.descripcionAlmacen || '';
    $('[data-restaurar-textos]', ficha).hidden = !textosPersonalizados(p);
    if (!nuevos.has(p.id)) editados.add(p.id);
    marcarCambios();
  }

  /* ---------- Editor de producto ---------- */
  let edicion = null; // copia de trabajo { ...producto, esNuevo }
  function abrirEditor(id) {
    const p = id ? porId.get(id) : null;
    edicion = p ? JSON.parse(JSON.stringify(p)) : { ...VJ.normalizarProducto({ producto: ' ' }), id: siguienteId(), producto: '', esNuevo: true };
    if (p) edicion.esNuevo = false;
    $('#tProducto').textContent = edicion.esNuevo ? 'Nuevo producto' : 'Editar producto';
    renderEditor();
    abrirHoja('#hojaProducto');
    $('#formProducto [data-ed="producto"]')?.focus({ preventScroll: true });
  }
  function renderEditor() {
    const e = edicion;
    const fotos = [e.imagen, ...e.galeria].filter(Boolean);
    if (ROL === 'visuales') {
      $('#formProducto').innerHTML = `
      <div class="ficha-ro"><strong>${esc(e.producto)}</strong><span>${esc(e.marca)} · ${esc(nombreCategoria(e.categoria))} · ID ${e.id}${e.codigo ? ' · Cód. ' + esc(e.codigo) : ''}</span></div>
      <div class="campo"><span>Fotos (la primera es la principal, máximo 9)</span></div>
      <div class="fotos-editor">
        ${fotos.map((f, i) => `<div class="foto-ed"><img src="${esc(srcVista(f))}" alt="">${i === 0 ? '<span class="principal">Principal</span>' : `<button class="hacer" data-hacer-principal="${i}">Hacer principal</button>`}<button class="quitar" data-quitar-foto="${i}" aria-label="Quitar foto">×</button></div>`).join('')}
      </div>
      <label class="soltar-zona" id="zonaFotos">Arrastra fotos aquí o toca para elegir (puedes elegir varias)<input type="file" accept="image/*" multiple hidden id="inputFotosEd"></label>
      <div class="fila-form"><input type="url" id="urlFotoEd" placeholder="…o pega la URL https de una foto" style="flex:1;height:40px;border:1px solid var(--linea);border-radius:9px;padding:0 10px"><button class="btn btn-mini" id="agregarUrlFoto">Agregar URL</button></div>
      <p class="nota">Las fotos se optimizan automáticamente (máx. 900 px, WebP) y se suben al publicar.</p>`;
      return;
    }
    $('#formProducto').innerHTML = `
      <label class="campo"><span>Nombre de almacén *</span><input data-ed="producto" value="${esc(e.nombreAlmacen || e.producto)}" required></label>
      <label class="campo"><span>Nombre comercial</span><input data-ed="nombreComercial" value="${esc(e.nombreAlmacen ? e.producto : '')}" placeholder="Usar el nombre de almacén"><span class="ayuda">Este nombre aparece en el catálogo y en los pedidos.</span></label>
      <div class="dos">
        <label class="campo"><span>Código</span><input data-ed="codigo" value="${esc(e.codigo)}" autocapitalize="characters" spellcheck="false"><span class="ayuda" id="ayudaCodigo">Opcional. Debe ser único.</span></label>
        <label class="campo"><span>Marca</span><input data-ed="marca" value="${esc(e.marca)}" list="listaMarcas"></label>
      </div>
      <div class="dos">
        <label class="campo"><span>Categoría</span><select data-ed="categoria">${opcionesCategoria(e.categoria)}</select></label>
        <label class="campo"><span>Módulo / almacén</span><input data-ed="modulo" value="${esc(e.modulo)}"></label>
      </div>
      <div class="dos">
        <label class="campo"><span>Unidad de venta</span><input data-ed="unidad" value="${esc(e.unidad || '')}" list="listaUnidades" placeholder="Unidad, Display, Bulto…" maxlength="20" autocapitalize="characters"><span class="ayuda">Medida de almacén: ${esc(VJ.nombreUnidad(e.unidadAlmacen ?? e.unidad) || 'Sin dato')}</span></label>
        <label class="campo"><span>Sublínea</span><input data-ed="sublinea" value="${esc(e.sublinea || '')}"></label>
      </div>
      <datalist id="listaUnidades"><option value="Unidad"><option value="Display"><option value="Bulto"><option value="Bulto-ristra"><option value="Caja"><option value="Paquete"><option value="Bolsa"><option value="Fardo"><option value="Kg"><option value="Multipack"></datalist>
      <div class="tres">
        <label class="campo"><span>Precio (USD) *</span><input data-ed="precio" value="${e.precio ? e.precio.toFixed(2) : ''}" inputmode="decimal" placeholder="0.00"></label>
        <label class="campo"><span>Descuento %</span><input data-ed="descuento" value="${e.descuento || ''}" inputmode="decimal" placeholder="0"></label>
        <label class="campo"><span>Stock</span><input data-ed="stock" value="${e.stock}" inputmode="numeric"></label>
      </div>
      <div class="campo"><span>Precio final</span><strong id="edFinal"></strong></div>
      <label class="opcion"><input type="checkbox" data-ed="oculto" ${e.oculto ? 'checked' : ''}><span>Ocultar del catálogo público al publicar los cambios</span></label>
      <label class="opcion"><input type="checkbox" data-ed="destacado" ${e.destacado ? 'checked' : ''}><span>Mostrar como destacado</span></label>
      <label class="campo" style="margin-top:10px"><span>Descripción para el cliente</span><textarea data-ed="descripcion" rows="4" placeholder="Presentación, sabor, uso…">${esc(e.descripcion)}</textarea></label>
      <div class="campo"><span>Fotos</span><span class="ayuda">Las fotos las carga la fase Visuales.</span></div>
      ${fotos.length ? `<div class="fotos-editor">${fotos.map(f => `<div class="foto-ed"><img src="${esc(srcVista(f))}" alt=""></div>`).join('')}</div>` : '<p class="nota">Este producto aún no tiene foto.</p>'}
      ${e.esNuevo ? '' : `<p class="nota">ID interno: ${e.id} (no cambia nunca; así el catálogo y los pedidos no se cruzan).</p>`}`;
    actualizarFinalEditor();
  }
  function leerEditor() {
    const f = $('#formProducto');
    const val = k => f.querySelector(`[data-ed="${k}"]`);
    if (!val('producto')) return; // modo Visuales: solo fotos
    const almacen = val('producto').value.replace(/\s+/g, ' ').trim();
    const comercial = val('nombreComercial').value.replace(/\s+/g, ' ').trim();
    Object.assign(edicion, nombresProducto(almacen, almacen ? comercial : ''));
    edicion.codigo = val('codigo').value.trim();
    edicion.marca = val('marca').value.replace(/\s+/g, ' ').trim();
    edicion.categoria = val('categoria').value;
    edicion.modulo = val('modulo').value.trim();
    const venta = val('unidad').value.trim().toUpperCase();
    if (venta !== edicion.unidad) {
      edicion.unidadAlmacen = edicion.unidadAlmacen ?? edicion.unidad;
      edicion.unidadManual = true;
      edicion.unidad = venta;
    }
    edicion.sublinea = val('sublinea').value.trim();
    if (edicion.esNuevo && !edicion.unidadManual) {
      edicion.unidadAlmacen = '';
      edicion.unidad = VJ.unidadDeInventario(edicion, '');
    }
    edicion.precio = VJ.parseNumero(val('precio').value);
    const d = val('descuento').value.trim(); edicion.descuento = d ? VJ.parsePorcentaje(d) : 0;
    edicion.stock = VJ.parseNumero(val('stock').value || '0');
    edicion.oculto = val('oculto').checked || undefined;
    edicion.destacado = val('destacado').checked;
    edicion.descripcion = val('descripcion').value.trim() || edicion.descripcionAlmacen || '';
  }
  function actualizarFinalEditor() {
    const f = $('#formProducto'); if (!f.querySelector('[data-ed]')) return;
    const precio = VJ.parseNumero(f.querySelector('[data-ed="precio"]').value);
    const d = VJ.parsePorcentaje(f.querySelector('[data-ed="descuento"]').value || '0');
    const pr = VJ.precioFinal({ id: edicion.id, precio: isNaN(precio) ? 0 : precio, descuento: isNaN(d) ? 0 : d }, idxPromos);
    $('#edFinal').innerHTML = isNaN(precio) ? '—' : `${dinero(pr.final)}${pr.descuento ? ` <small style="color:var(--rojo-700)">(-${pr.descuento}%${pr.fuente === 'promo' ? ' por promoción' : ''})</small>` : ''}`;
    const cod = f.querySelector('[data-ed="codigo"]').value.trim();
    const dup = cod && inv.some(p => p.id !== edicion.id && VJ.claveCodigo(p.codigo) === VJ.claveCodigo(cod));
    const ay = $('#ayudaCodigo'); ay.textContent = dup ? 'Ese código ya lo usa otro producto.' : 'Opcional. Debe ser único.'; ay.classList.toggle('error', !!dup);
    f.querySelector('[data-ed="codigo"]').classList.toggle('error', !!dup);
  }
  function guardarEditor() {
    if (ROL === 'visuales') {
      const p = porId.get(edicion.id); if (!p) return;
      p.imagen = edicion.imagen || ''; p.galeria = edicion.galeria.filter(Boolean).slice(0, 8);
      editados.add(p.id); cerrarHojas(); renderTodo(); marcarCambios(); aviso('Fotos actualizadas. Se subirán al publicar.');
      return;
    }
    leerEditor();
    const e = edicion;
    if (!e.producto) { aviso('Escribe el nombre del producto.'); return; }
    if (isNaN(e.precio) || e.precio < 0) { aviso('Escribe un precio válido.'); return; }
    if (isNaN(e.descuento) || e.descuento < 0 || e.descuento > 90) { aviso('El descuento debe estar entre 0 y 90 %.'); return; }
    if (isNaN(e.stock) || e.stock < 0) { aviso('El stock debe ser un número.'); return; }
    if (e.codigo && inv.some(p => p.id !== e.id && p.codigo && VJ.claveModuloCodigo(p.modulo, p.codigo) === VJ.claveModuloCodigo(e.modulo, e.codigo))) { aviso('Ese código ya lo usa otro producto del mismo módulo.'); return; }
    const firma = VJ.firmaProducto(e);
    const gemelo = inv.find(p => p.id !== e.id && VJ.firmaProducto(p) === firma);
    if (gemelo && !confirm(`Ya existe “${gemelo.producto}” de la marca ${gemelo.marca || '(sin marca)'} (ID ${gemelo.id}). ¿Guardar de todos modos?`)) return;
    const limpio = VJ.normalizarProducto(e); limpio.id = e.id;
    if (e.esNuevo) {
      if (porId.has(limpio.id)) limpio.id = siguienteId();
      inv.unshift(limpio); nuevos.add(limpio.id);
    } else {
      const i = inv.findIndex(p => p.id === e.id); if (i < 0) return;
      inv[i] = limpio; editados.add(limpio.id);
    }
    reindexar(); cerrarHojas(); renderTodo(); marcarCambios();
    aviso(e.esNuevo ? 'Producto agregado.' : 'Producto actualizado.');
  }
  async function agregarFotosEditor(files) {
    const lista = [...files].filter(f => /^image\//.test(f.type));
    if (!lista.length) return;
    leerEditor();
    aviso(`Optimizando ${lista.length} foto${lista.length === 1 ? '' : 's'}…`);
    for (const f of lista) {
      try {
        const ruta = await prepararFotoProducto(edicion.id, f);
        if (!edicion.imagen) edicion.imagen = ruta; else if (!edicion.galeria.includes(ruta) && edicion.imagen !== ruta) edicion.galeria.push(ruta);
      } catch (err) { aviso('No se pudo procesar ' + f.name + ': ' + err.message); }
    }
    edicion.galeria = edicion.galeria.slice(0, 8);
    renderEditor();
  }

  /* ---------- Fotos repetidas entre productos ----------
     Cada foto se guarda como <id>-<huella>.webp; la huella sale del contenido,
     así que dos productos con la misma huella tienen exactamente la misma foto. */
  const huellaFoto = r => (String(r || '').match(/-([0-9a-f]{10})\.[a-z]+$/i) || [])[1] || '';
  const productoConMismaFoto = (ruta, id) => { const h = huellaFoto(ruta); return h ? inv.find(x => x.id !== id && huellaFoto(x.imagen) === h) : null; };
  function fotosRepetidas() {
    const grupos = new Map();
    inv.forEach(x => { const h = huellaFoto(x.imagen); if (h) grupos.set(h, [...(grupos.get(h) || []), x.id]); });
    const rep = new Map();
    for (const ids of grupos.values()) if (ids.length > 1) ids.forEach(id => rep.set(id, ids.filter(o => o !== id)));
    return rep;
  }

  /* ---------- Foto rápida desde la tabla ---------- */
  let fotoRapidaId = null;
  async function asignarFotoRapida(id, file) {
    const p = porId.get(id); if (!p || !file) return;
    try {
      const ruta = await prepararFotoProducto(id, file);
      const gemelo = productoConMismaFoto(ruta, id);
      if (gemelo && !confirm(`Esta foto es idéntica a la de “${gemelo.producto}” (ID ${gemelo.id}, ${gemelo.marca}).\n\n¿Seguro que también corresponde a “${p.producto}”?`)) { aviso('Foto descartada.'); return; }
      p.imagen = ruta; // reemplaza la principal; la galería se gestiona con “Galería”
      if (!nuevos.has(id)) editados.add(id);
      renderFotos(); marcarCambios();
      aviso('Foto lista. Se subirá al publicar.');
    } catch (e) { aviso('No se pudo procesar la foto: ' + e.message); }
  }

  /* ---------- Acciones en lote ---------- */
  function accionLote(a) {
    const ids = [...seleccion].filter(id => porId.has(id));
    if (!ids.length) return;
    if (a === 'limpiar') { seleccion.clear(); renderTabla(); return; }
    if (a === 'descuento') {
      const n = VJ.parsePorcentaje($('#loteDesc').value || '0');
      if (isNaN(n) || n < 0 || n > 90) { aviso('Escribe un descuento entre 0 y 90.'); return; }
      ids.forEach(id => { porId.get(id).descuento = VJ.limitarDescuento(n); editados.add(id); });
      aviso(`Descuento de ${n}% aplicado a ${ids.length} productos.`);
    }
    if (a === 'categoria') { const c = $('#loteCat').value; ids.forEach(id => { porId.get(id).categoria = c; editados.add(id); }); aviso(`Categoría cambiada en ${ids.length} productos.`); }
    if (a === 'ocultar' || a === 'mostrar') {
      for (const id of ids) {
        const p = porId.get(id);
        if (!!p.oculto === (a === 'ocultar')) continue;
        p.oculto = a === 'ocultar' || undefined;
        if (!nuevos.has(id)) editados.add(id);
      }
      seleccion.clear();
      renderKPIs(); renderTabla(); marcarCambios();
      aviso('La visibilidad del catálogo se actualizará al publicar los cambios.');
      return;
    }
    if (a === 'destacar' || a === 'no-destacar') ids.forEach(id => { porId.get(id).destacado = a === 'destacar'; editados.add(id); });
    if (a === 'promo') {
      const pr = promos.find(p => p.id === $('#lotePromo').value);
      if (!pr) { aviso('Primero crea una promoción en la pestaña Promociones del mes.'); return; }
      pr.productos = [...new Set([...pr.productos, ...ids])];
      reindexar(); aviso(`${ids.length} productos añadidos a “${pr.titulo || pr.id}”.`);
    }
    if (a === 'eliminar') {
      if (!confirm(`¿Eliminar ${ids.length} producto${ids.length === 1 ? '' : 's'}? Se quitarán también de las promociones.`)) return;
      const set = new Set(ids);
      inv = inv.filter(p => !set.has(p.id));
      promos.forEach(pr => { pr.productos = pr.productos.filter(id => !set.has(id)); });
      seleccion.clear(); reindexar();
    }
    renderTodo(); marcarCambios();
  }

  /* =======================================================================
     PROMOCIONES
     ======================================================================= */
  const ETQ_ESTADO = { activa: 'Activa', programada: 'Programada', vencida: 'Vencida', inactiva: 'Desactivada' };
  function fechaLarga(iso) { if (!iso) return '—'; const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString('es-VE', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function renderPromos() {
    const cont = $('#listaPromos'); if (!cont) return;
    if (!promos.length) { cont.innerHTML = '<div class="vacio-adm">Aún no hay promociones. Crea la del mes con el botón de arriba.</div>'; return; }
    const orden = { activa: 0, programada: 1, inactiva: 2, vencida: 3 };
    const lista = [...promos].sort((a, b) => orden[VJ.estadoPromo(a)] - orden[VJ.estadoPromo(b)] || (b.desde || '').localeCompare(a.desde || ''));
    cont.innerHTML = lista.map(p => {
      const est = VJ.estadoPromo(p);
      const n = p.productos.filter(id => porId.has(id)).length;
      const img = srcVista(p.imagen);
      return `<article class="promo-card" data-promo-id="${esc(p.id)}">
        <div class="portada ${p.color}">${img ? `<img src="${esc(img)}" alt="">` : `<strong>${esc(p.etiqueta || (p.descuento ? '-' + p.descuento + '%' : ''))} ${esc(p.titulo)}</strong>`}</div>
        <div class="info">
          <h3>${esc(p.titulo || '(sin título)')}</h3>
          <div><span class="estado ${est}">${ETQ_ESTADO[est]}</span></div>
          <div>${fechaLarga(p.desde)} → ${fechaLarga(p.hasta)}</div>
          <div>${n} producto${n === 1 ? '' : 's'}${p.descuento ? ` · ${p.descuento}% de descuento` : ' · sin descuento automático'}</div>
        </div>
        <div class="acciones-promo">
          <button class="btn btn-mini btn-azul" data-pr="editar">Editar</button>
          <button class="btn btn-mini" data-pr="activar">${p.activo ? 'Desactivar' : 'Activar'}</button>
          <button class="btn btn-mini" data-pr="duplicar">Duplicar</button>
          <button class="btn btn-mini" data-pr="ver">Ver productos</button>
          <button class="btn btn-mini btn-peligro" data-pr="borrar">Eliminar</button>
        </div>
      </article>`;
    }).join('');
  }
  function mesActual(offset = 0) {
    const d = new Date(); const ini = new Date(d.getFullYear(), d.getMonth() + offset, 1); const fin = new Date(d.getFullYear(), d.getMonth() + offset + 1, 0);
    return { desde: VJ.hoyISO(ini), hasta: VJ.hoyISO(fin), nombre: ini.toLocaleDateString('es-VE', { month: 'long' }) };
  }
  const slug = t => VJ.normTexto(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
  function idPromoUnico(base) { let id = slug(base) || 'promo', n = 2; const b = id; while (promos.some(p => p.id === id)) id = b + '-' + (n++); return id; }

  let edicionPromo = null;
  function abrirPromo(id, plantilla) {
    const p = id ? promos.find(x => x.id === id) : null;
    edicionPromo = p ? JSON.parse(JSON.stringify(p)) : Object.assign(VJ.normalizarPromociones([{ id: 'nueva' }])[0], { id: '', activo: true }, plantilla || {});
    edicionPromo.esNueva = !p;
    $('#tPromo').textContent = p ? 'Editar promoción' : 'Nueva promoción';
    renderEditorPromo();
    abrirHoja('#hojaPromo');
  }
  function renderEditorPromo() {
    const e = edicionPromo;
    const elegidos = e.productos.map(id => porId.get(id)).filter(Boolean);
    $('#formPromo').innerHTML = `
      <label class="campo"><span>Título *</span><input data-ep="titulo" value="${esc(e.titulo)}" placeholder="Ej.: Semana de la despensa"></label>
      <label class="campo"><span>Descripción corta</span><input data-ep="descripcion" value="${esc(e.descripcion)}" placeholder="Ej.: Aceites, harinas y granos con precios especiales"></label>
      <div class="tres">
        <label class="campo"><span>Desde</span><input type="date" data-ep="desde" value="${esc(e.desde)}"></label>
        <label class="campo"><span>Hasta</span><input type="date" data-ep="hasta" value="${esc(e.hasta)}"></label>
        <label class="campo"><span>Descuento % (opcional)</span><input data-ep="descuento" value="${e.descuento || ''}" inputmode="decimal" placeholder="0"><span class="ayuda">Se aplica a los productos elegidos.</span></label>
      </div>
      <div class="tres">
        <label class="campo"><span>Texto grande del banner</span><input data-ep="etiqueta" value="${esc(e.etiqueta)}" maxlength="24" placeholder="-20%, 2x1, Nuevo…"></label>
        <label class="campo"><span>Color del banner</span><select data-ep="color"><option value="azul" ${e.color === 'azul' ? 'selected' : ''}>Azul</option><option value="rojo" ${e.color === 'rojo' ? 'selected' : ''}>Rojo</option></select></label>
        <label class="opcion" style="align-self:end;margin-bottom:12px"><input type="checkbox" data-ep="activo" ${e.activo ? 'checked' : ''}><span>Activa</span></label>
      </div>
      <div class="campo"><span>Imagen del banner</span><span class="ayuda">La sube la fase Visuales (pestaña Banners). Sin imagen se muestra un banner con texto y colores de la marca.</span></div>
      <div class="banner-prev">${e.imagen ? `<img src="${esc(srcVista(e.imagen))}" alt="">` : 'Banner de texto'}</div>
      <div class="campo"><span>Productos de la promoción (${elegidos.length})</span></div>
      <div class="selector-productos">
        <input type="search" id="buscarPromoProd" placeholder="Buscar por nombre, marca, código o ID para agregar">
        <div class="resultados-sel" id="resultadosPromo"></div>
        <div class="elegidos">${elegidos.map(p => `<span class="elegido"><span>${esc(p.producto)}</span><button data-quitar-prod="${p.id}" aria-label="Quitar ${esc(p.producto)}">×</button></span>`).join('') || '<span class="nota" style="margin:0">Ninguno todavía. Un banner sin productos sirve solo como anuncio.</span>'}</div>
      </div>`;
  }
  function leerEditorPromo() {
    const f = $('#formPromo'), v = k => f.querySelector(`[data-ep="${k}"]`);
    const e = edicionPromo;
    e.titulo = v('titulo').value.trim(); e.descripcion = v('descripcion').value.trim();
    e.desde = v('desde').value; e.hasta = v('hasta').value; e.etiqueta = v('etiqueta').value.trim();
    e.color = v('color').value; e.activo = v('activo').checked;
    const d = v('descuento').value.trim(); e.descuento = d ? VJ.parsePorcentaje(d) : 0;
  }
  function buscarParaPromo(q) {
    const terms = VJ.terminosBusqueda(q);
    const res = $('#resultadosPromo');
    if (!terms.length) { res.innerHTML = ''; return; }
    const ya = new Set(edicionPromo.productos);
    const lista = inv.filter(p => { const t = VJ.normTexto(`${p.id} ${p.codigo} ${p.producto} ${p.marca}`); return terms.every(w => t.includes(w)); });
    res.innerHTML = (lista.length > 1 ? `<div class="item-sel"><strong>${lista.length} resultados</strong><button class="btn btn-mini" data-agregar-todos>Agregar todos</button></div>` : '') +
      lista.slice(0, 40).map(p => `<div class="item-sel"><span>${esc(p.producto)} <small>· ${esc(p.marca)} · ID ${p.id}${p.codigo ? ' · ' + esc(p.codigo) : ''}</small></span>${ya.has(p.id) ? '<small>Ya agregado</small>' : `<button class="btn btn-mini" data-agregar-prod="${p.id}">Agregar</button>`}</div>`).join('') || '<div class="item-sel">Sin resultados</div>';
    res._lista = lista;
  }
  function guardarPromo() {
    leerEditorPromo();
    const e = edicionPromo;
    if (!e.titulo && !e.imagen) { aviso('Ponle un título o sube una imagen.'); return; }
    if (e.desde && e.hasta && e.desde > e.hasta) { aviso('La fecha “desde” es posterior a “hasta”.'); return; }
    if (isNaN(e.descuento) || e.descuento < 0 || e.descuento > 90) { aviso('El descuento debe estar entre 0 y 90 %.'); return; }
    if (e.esNueva) e.id = idPromoUnico(e.titulo || 'promo');
    const limpio = VJ.normalizarPromociones([e])[0]; limpio.id = e.id;
    const i = promos.findIndex(p => p.id === e.id);
    if (i >= 0) promos[i] = limpio; else promos.unshift(limpio);
    reindexar(); cerrarHojas(); renderTodo(); marcarCambios();
    aviso('Promoción guardada.');
  }

  /* =======================================================================
     HISTORIAL Y ESTADÍSTICAS DE DESCUENTOS (vía conector)
     ======================================================================= */
  const hist = { cargado: false, cargando: false, prepedidos: [], descuentos: [], tasas: [] };
  const n2 = x => Math.round((Number(x) || 0) * 100) / 100;
  const diaDe = iso => String(iso || '').slice(0, 10);
  function pintarEstadoConector(msg) {
    const el = $('#estadoConector'); if (!el) return;
    el.innerHTML = msg || (VJ.urlConector() ? `URL configurada: <code>${esc(VJ.urlConector())}</code>` : '<span class="alerta-txt">Aún no está configurado: los prepedidos se quedan en el equipo de cada vendedor. Sigue las instrucciones de conector.gs y pega la URL en conector.js.</span>');
  }
  async function probarConector() {
    if (!VJ.urlConector()) { pintarEstadoConector(); return; }
    pintarEstadoConector('Probando…');
    try { await VJ.conector('verificar', { clave: claveSesion }, 15000); pintarEstadoConector(`<span class="baja">✓ Conector en línea y clave aceptada.</span> <code>${esc(VJ.urlConector())}</code>`); }
    catch (e) { pintarEstadoConector(`<span class="alerta-txt">✕ ${esc(e.message)}</span>`); }
  }
  async function cargarHistorial() {
    const est = $('#histEstado');
    if (!VJ.urlConector()) {
      est.innerHTML = '<span class="alerta-txt">El conector no está configurado.</span> Instálalo con las instrucciones de <code>conector.gs</code> y pega su URL en <code>conector.js</code>.';
      return;
    }
    if (!$('#hPrivado').value.trim()) { est.textContent='Introduce el acceso privado de administración y pulsa Actualizar.'; return; }
    hist.cargando = true; est.textContent = 'Cargando historial…'; $('#btnHistCargar').disabled = true;
    try {
      const d = await VJ.conector('historial', { clave: $('#hPrivado').value.trim(), desde: $('#hDesde').value, hasta: $('#hHasta').value }, 45000);
      Object.assign(hist, { prepedidos: d.prepedidos || [], descuentos: d.descuentos || [], tasas: d.tasas || [], cargado: true });
      const vend = [...new Set(hist.prepedidos.map(p => p.vendedor).filter(Boolean))].sort();
      const sel = $('#hVendedor'), actual = sel.value;
      sel.innerHTML = '<option value="">Todos</option>' + vend.map(v => `<option>${esc(v)}</option>`).join(''); sel.value = vend.includes(actual) ? actual : '';
      est.textContent = `Actualizado ${new Date().toLocaleTimeString('es-VE')} · ${hist.prepedidos.length} prepedidos, ${hist.descuentos.length} productos con descuento.`;
      renderHistorial();
    } catch (e) { est.innerHTML = `<span class="alerta-txt">No se pudo leer el historial: ${esc(e.message)}</span>`; }
    finally { hist.cargando = false; $('#btnHistCargar').disabled = false; }
  }
  function filtrosHist() {
    const v = $('#hVendedor').value, terms = VJ.terminosBusqueda($('#hBuscar').value);
    const pasa = o => (!v || o.vendedor === v) && (!terms.length || terms.every(w => VJ.normTexto([o.numero, o.producto, o.cliente, o.codigo, o.vendedor].join(' ')).includes(w)));
    return { pre: hist.prepedidos.filter(pasa), desc: hist.descuentos.filter(pasa) };
  }
  function agrupar(lista, clave, valor) {
    const m = new Map(); lista.forEach(o => { const k = clave(o); m.set(k, n2((m.get(k) || 0) + valor(o))); });
    return [...m.entries()];
  }
  function graficoBarras(datos, fmt) {
    if (!datos.length) return '<p class="nota">Sin datos.</p>';
    const max = Math.max(...datos.map(d => d[1])) || 1;
    return `<div class="barras">${datos.map(([k, v], i) => `<div class="barra" style="--i:${i}"><span class="barra-k" title="${esc(k)}">${esc(k)}</span><span class="barra-v"><i style="--w:${(v / max * 100).toFixed(1)}%"></i></span><b>${fmt(v)}</b></div>`).join('')}</div>`;
  }
  function graficoLinea(puntos, fmt, color) {
    if (puntos.length < 2) return puntos.length ? `<p class="nota">${esc(puntos[0][0])}: <strong>${fmt(puntos[0][1])}</strong></p>` : '<p class="nota">Sin datos.</p>';
    const W = 560, H = 190, pl = 8, pr = 8, pt = 14, pb = 26;
    const ys = puntos.map(p => p[1]), min = Math.min(...ys), max = Math.max(...ys), rango = (max - min) || 1;
    const x = i => pl + i * (W - pl - pr) / (puntos.length - 1), y = v => pt + (1 - (v - min) / rango) * (H - pt - pb);
    const d = puntos.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[1]).toFixed(1)}`).join(' ');
    const area = `${d} L${x(puntos.length - 1).toFixed(1)},${H - pb} L${x(0).toFixed(1)},${H - pb} Z`;
    const etq = [0, puntos.length - 1].map(i => `<text x="${x(i)}" y="${H - 8}" text-anchor="${i ? 'end' : 'start'}">${esc(puntos[i][0].split('-').reverse().slice(0, 2).join('/'))}</text>`).join('');
    return `<svg class="linea-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Serie de ${puntos.length} puntos, de ${fmt(min)} a ${fmt(max)}">
      <path d="${area}" fill="${color}" opacity=".12"/><path class="trazo" pathLength="1" d="${d}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
      ${puntos.map((p, i) => `<circle cx="${x(i).toFixed(1)}" cy="${y(p[1]).toFixed(1)}" r="3.5" fill="${color}"><title>${esc(p[0])}: ${fmt(p[1])}</title></circle>`).join('')}
      <text x="${W - pr}" y="${pt - 2}" text-anchor="end">${fmt(max)}</text>${etq}</svg>`;
  }
  function contarHasta(el, fin, fmt) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = fmt(fin); return; }
    const t0 = performance.now(), dur = 650;
    const paso = t => { const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3); el.textContent = fmt(fin * e); if (k < 1) requestAnimationFrame(paso); };
    requestAnimationFrame(paso);
  }
  function renderHistorial() {
    $('#histContenido').hidden = false; $('#btnHistExcel').disabled = !hist.cargado;
    const { pre, desc } = filtrosHist();
    // Descuento de cada prepedido = por producto + sobre el pedido
    const descPre = p => (Number(p.descuento_vendedor_usd) || 0) + (Number(p.descuento_pedido_usd) || 0);
    const bsPre = p => p.descuento_total_bs !== '' && p.descuento_total_bs != null ? Number(p.descuento_total_bs) || 0 : descPre(p) * (Number(p.tasa_bcv) || 0);
    const totalDesc = n2(pre.reduce((a, p) => a + descPre(p), 0));
    const totalPedido = n2(pre.reduce((a, p) => a + (Number(p.descuento_pedido_usd) || 0), 0));
    const totalBs = n2(pre.reduce((a, p) => a + bsPre(p), 0));
    const conDesc = pre.filter(p => descPre(p) > 0).length;
    const ventas = n2(pre.reduce((a, p) => a + (Number(p.total_usd) || 0), 0));
    const pctProm = desc.length ? desc.reduce((a, d) => a + (Number(d.descuento_vendedor_pct) || 0), 0) / desc.length : 0;
    const porVend = agrupar(pre.filter(p => descPre(p) > 0), p => p.vendedor || '—', descPre).sort((a, b) => b[1] - a[1]);
    const kpis = [[pre.length, 'Prepedidos', x => Math.round(x).toLocaleString('es-VE')], [conDesc, 'Con descuento', x => Math.round(x).toLocaleString('es-VE')],
      [ventas, 'Total prepedidos', dinero], [totalDesc, 'Descuento otorgado', dinero], [totalPedido, 'Descuento sobre pedidos', dinero], [totalBs, 'Descuento en Bs', VJ.dineroBs],
      [pctProm, '% promedio', x => x.toFixed(1) + '%']];
    $('#histKpis').innerHTML = kpis.map(([, t], i) => `<div class="kpi" style="--i:${i}"><b data-k="${i}">0</b><span>${t}</span></div>`).join('')
      + (porVend[0] ? `<div class="kpi" style="--i:7"><b style="font-size:18px">${esc(porVend[0][0])}</b><span>Más descuento otorgado</span></div>` : '');
    kpis.forEach(([v, , fmt], i) => contarHasta($(`#histKpis [data-k="${i}"]`), v, fmt));
    $('#gVendedor').innerHTML = graficoBarras(porVend.slice(0, 10), dinero);
    $('#gDia').innerHTML = graficoLinea(agrupar(pre.filter(p => descPre(p) > 0), p => diaDe(p.recibido_servidor), descPre).sort((a, b) => a[0].localeCompare(b[0])), dinero, '#e2001a');
    $('#gProducto').innerHTML = graficoBarras(agrupar(desc, d => d.producto || '—', d => Number(d.descuento_total_usd) || 0).sort((a, b) => b[1] - a[1]).slice(0, 8), dinero);
    const tasas = new Map(); hist.tasas.forEach(t => tasas.set(diaDe(t.fecha), Number(t.tasa)));
    ((tasa && tasa.historial) || []).forEach(h => { if (!tasas.has(h.fecha)) tasas.set(h.fecha, h.tasa); });
    $('#gTasa').innerHTML = graficoLinea([...tasas.entries()].filter(([f]) => (!$('#hDesde').value || f >= $('#hDesde').value) && (!$('#hHasta').value || f <= $('#hHasta').value)).sort((a, b) => a[0].localeCompare(b[0])), x => VJ.dineroBs(x), '#1f4fd1');
    $('#tablaPre').innerHTML = `<thead><tr><th>Fecha</th><th>Prepedido</th><th>Responsable</th><th>Cliente</th><th class="num">Subtotal</th><th class="num">Desc. productos</th><th class="num">Desc. pedido</th><th class="num">Desc. total</th><th class="num">Total USD</th><th class="num">Tasa</th><th class="num">Total Bs</th></tr></thead><tbody>
      ${pre.slice().reverse().slice(0, 1000).map(p => `<tr><td>${esc(new Date(p.recibido_servidor).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }))}</td><td><strong>${esc(p.numero)}</strong></td><td>${esc(p.vendedor)}</td><td>${esc(p.cliente)}</td><td class="num">${dinero(p.subtotal_usd)}</td><td class="num">${Number(p.descuento_vendedor_usd) ? '-' + dinero(p.descuento_vendedor_usd) : '—'}</td><td class="num">${Number(p.descuento_pedido_usd) ? `-${dinero(p.descuento_pedido_usd)}<br><small>${esc(p.descuento_pedido_pct)}%</small>` : '—'}</td><td class="num alerta-txt"><strong>${descPre(p) ? '-' + dinero(descPre(p)) : '—'}</strong>${Number(p.descuento_total_pct) ? `<br><small>${esc(p.descuento_total_pct)}%</small>` : ''}</td><td class="num"><strong>${dinero(p.total_usd)}</strong></td><td class="num">${p.tasa_bcv ? VJ.dineroBs(p.tasa_bcv) : '—'}</td><td class="num">${p.total_bs !== '' && p.total_bs != null ? VJ.dineroBs(p.total_bs) : '—'}</td></tr>`).join('') || '<tr><td colspan="11">No hay prepedidos con estos filtros.</td></tr>'}</tbody>`;
    $('#tablaHist').innerHTML = `<thead><tr><th>Fecha</th><th>Prepedido</th><th>Vendedor</th><th>Cliente</th><th>Producto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Desc.</th><th class="num">Descuento USD</th><th class="num">Tasa</th><th class="num">Descuento Bs</th></tr></thead><tbody>
      ${desc.slice().reverse().slice(0, 1000).map(d => `<tr><td>${esc(new Date(d.recibido_servidor).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' }))}</td><td>${esc(d.numero)}</td><td>${esc(d.vendedor)}</td><td>${esc(d.cliente)}</td><td>${esc(d.producto)}${d.codigo ? `<br><small>${esc(d.codigo)}</small>` : ''}</td><td class="num">${esc(d.cantidad)}</td><td class="num">${dinero(d.precio_catalogo_usd)}</td><td class="num alerta-txt">-${esc(d.descuento_vendedor_pct)}%</td><td class="num"><strong>${dinero(d.descuento_total_usd)}</strong></td><td class="num">${d.tasa_bcv ? VJ.dineroBs(d.tasa_bcv) : '—'}</td><td class="num">${d.descuento_total_bs !== '' ? VJ.dineroBs(d.descuento_total_bs) : '—'}</td></tr>`).join('') || '<tr><td colspan="11">No hay descuentos con estos filtros.</td></tr>'}</tbody>`;
  }
  function exportarHistorial() {
    if (typeof XLSX === 'undefined') { aviso('La librería de Excel aún está cargando.'); return; }
    const { pre, desc } = filtrosHist();
    const wb = XLSX.utils.book_new();
    const hoja = (filas, nombre, cols) => { const ws = XLSX.utils.json_to_sheet(filas.length ? filas : [{}]); if (cols) ws['!cols'] = cols.map(w => ({ wch: w })); XLSX.utils.book_append_sheet(wb, ws, nombre); };
    hoja(desc.map(d => ({ 'Fecha': new Date(d.recibido_servidor), 'Prepedido': d.numero, 'Vendedor': d.vendedor, 'Cliente': d.cliente, 'Código': d.codigo, 'Producto': d.producto, 'Marca': d.marca, 'Cantidad': Number(d.cantidad), 'Precio catálogo USD': Number(d.precio_catalogo_usd), 'Descuento %': Number(d.descuento_vendedor_pct), 'Precio final USD': Number(d.precio_final_usd), 'Descuento total USD': Number(d.descuento_total_usd), 'Total línea USD': Number(d.total_linea_usd), 'Tasa BCV': Number(d.tasa_bcv) || '', 'Descuento total Bs': d.descuento_total_bs === '' ? '' : Number(d.descuento_total_bs), 'Total línea Bs': d.total_linea_bs === '' ? '' : Number(d.total_linea_bs) })), 'Descuentos', [17, 11, 18, 22, 12, 40, 18, 9, 12, 10, 12, 14, 12, 10, 14, 14]);
    hoja(pre.map(p => ({ 'Prepedido': p.numero, 'Fecha': new Date(p.recibido_servidor), 'Vendedor': p.vendedor, 'Cliente': p.cliente, 'Teléfono': p.telefono, 'Artículos': Number(p.articulos), 'Subtotal USD': Number(p.subtotal_usd), 'Ahorro promociones USD': Number(p.ahorro_promociones_usd), 'Descuento por producto USD': Number(p.descuento_vendedor_usd) || 0, 'Descuento sobre pedido %': Number(p.descuento_pedido_pct) || 0, 'Descuento sobre pedido USD': Number(p.descuento_pedido_usd) || 0, 'Descuento total USD': n2((Number(p.descuento_vendedor_usd) || 0) + (Number(p.descuento_pedido_usd) || 0)), 'Descuento total %': Number(p.descuento_total_pct) || 0, 'Total USD': Number(p.total_usd), 'Tasa BCV': Number(p.tasa_bcv) || '', 'Fecha tasa': p.fecha_tasa, 'Total Bs': p.total_bs === '' ? '' : Number(p.total_bs), 'Descuento total Bs': p.descuento_total_bs === '' || p.descuento_total_bs == null ? '' : Number(p.descuento_total_bs) })), 'Prepedidos', [11, 17, 18, 22, 14, 9, 12, 14, 14, 13, 14, 14, 12, 11, 10, 11, 14, 14]);
    const porV = new Map();
    desc.forEach(d => { const k = d.vendedor || '—'; const o = porV.get(k) || { 'Vendedor': k, 'Productos descontados': 0, 'Descuento total USD': 0, 'Descuento total Bs': 0, '% promedio': 0 }; o['Productos descontados']++; o['Descuento total USD'] = n2(o['Descuento total USD'] + (Number(d.descuento_total_usd) || 0)); o['Descuento total Bs'] = n2(o['Descuento total Bs'] + (Number(d.descuento_total_bs) || 0)); o['% promedio'] += Number(d.descuento_vendedor_pct) || 0; porV.set(k, o); });
    pre.forEach(p => { const k = p.vendedor || '—'; if (!porV.has(k) && !(Number(p.descuento_pedido_usd) > 0)) return; const o = porV.get(k) || { 'Vendedor': k, 'Productos descontados': 0, 'Descuento total USD': 0, 'Descuento total Bs': 0, '% promedio': 0 }; o['Descuento sobre pedidos USD'] = n2((o['Descuento sobre pedidos USD'] || 0) + (Number(p.descuento_pedido_usd) || 0)); porV.set(k, o); });
    hoja([...porV.values()].map(o => ({ 'Vendedor': o.Vendedor, 'Prepedidos': pre.filter(p => (p.vendedor || '—') === o.Vendedor).length, 'Productos descontados': o['Productos descontados'], 'Descuento por producto USD': o['Descuento total USD'], 'Descuento sobre pedidos USD': o['Descuento sobre pedidos USD'] || 0, 'Descuento total USD': n2(o['Descuento total USD'] + (o['Descuento sobre pedidos USD'] || 0)), '% promedio por producto': o['Productos descontados'] ? n2(o['% promedio'] / o['Productos descontados']) : 0 })), 'Resumen por vendedor', [22, 11, 12, 16, 16, 14, 14]);
    const tasas = new Map(); hist.tasas.forEach(t => tasas.set(diaDe(t.fecha), { 'Fecha': diaDe(t.fecha), 'Tasa BCV (Bs/USD)': Number(t.tasa), 'Fuente': t.fuente }));
    ((tasa && tasa.historial) || []).forEach(h => { if (!tasas.has(h.fecha)) tasas.set(h.fecha, { 'Fecha': h.fecha, 'Tasa BCV (Bs/USD)': h.tasa, 'Fuente': h.fuente }); });
    hoja([...tasas.values()].sort((a, b) => a.Fecha.localeCompare(b.Fecha)), 'Tasas BCV', [12, 16, 30]);
    XLSX.writeFile(wb, `historial-descuentos-${VJ.hoyISO()}.xlsx`);
  }

  /* =======================================================================
     TASA BCV (fase Inventario)
     ======================================================================= */
  let tasaPropuesta = null;
  function pintarBotonTasa() {
    const b = $('#btnTasa'); if (!b) return;
    if (!tasa) { b.textContent = 'Tasa BCV: sin cargar'; b.classList.add('tasa-vieja'); return; }
    const vieja = VJ.diasDesde(tasa.fecha) > 0;
    b.textContent = `Tasa BCV: ${VJ.dineroBs(tasa.tasa)}${tasa.fecha ? ' · ' + tasa.fecha.split('-').reverse().join('/') : ''}`;
    b.classList.toggle('tasa-vieja', vieja);
    b.title = vieja ? 'La tasa no es de hoy: actualízala' : 'Tasa del día';
  }
  async function consultarTasaBCV() {
    const fallos = [];
    for (const f of TIENDA.fuentesTasa) {
      const ctrl = new AbortController(); const reloj = setTimeout(() => ctrl.abort(), 9000);
      try {
        const r = await fetch(f.url, { signal: ctrl.signal, headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (!r.ok) throw new Error('respondió ' + r.status);
        const x = VJ.extraerTasa(await r.json());
        if (!x) throw new Error('formato no reconocido');
        return { ...x, fuente: f.nombre };
      } catch (e) { fallos.push(`${f.nombre}: ${e.name === 'AbortError' ? 'no respondió' : e.message}`); }
      finally { clearTimeout(reloj); }
    }
    throw new Error(fallos.join(' · '));
  }
  function abrirTasa() {
    tasaPropuesta = null;
    const actual = tasa ? `<strong>${VJ.dineroBs(tasa.tasa)}</strong> por USD · fecha ${esc(tasa.fecha || '—')} · ${esc(tasa.fuente || '')}` : 'Todavía no hay tasa publicada: el catálogo muestra solo dólares.';
    $('#formTasa').innerHTML = `
      <div class="ficha-ro"><span>Tasa publicada</span><div>${actual}</div></div>
      <div class="tarjeta-tasa" id="consultaTasa"><p class="nota" style="margin:0">Consultando la tasa oficial del día…</p></div>
      <h3 class="sub-tasa">O escríbela a mano</h3>
      <div class="dos">
        <label class="campo"><span>Bolívares por 1 USD</span><input id="tasaManual" inputmode="decimal" placeholder="Ej.: 245,6712" autocomplete="off"></label>
        <label class="campo"><span>Fecha de la tasa</span><input type="date" id="fechaManual" value="${VJ.hoyISO()}"></label>
      </div>
      <button class="btn" id="usarManual">Usar esta tasa</button>
      <p class="nota" style="margin-top:14px">Confírmala siempre en <a href="https://www.bcv.org.ve/" target="_blank" rel="noopener">bcv.org.ve</a> (tipo de cambio oficial, dólar). La consulta automática usa servicios públicos que replican la tasa del BCV, no al BCV directamente.</p>
      <div class="error-clave" id="errorTasa" aria-live="polite"></div>`;
    abrirHoja('#hojaTasa');
    buscarTasa();
  }
  async function buscarTasa() {
    const caja = $('#consultaTasa'); if (!caja) return;
    caja.innerHTML = '<p class="nota" style="margin:0">Consultando la tasa oficial del día…</p>';
    try {
      const x = await consultarTasaBCV();
      if (!$('#consultaTasa')) return;
      tasaPropuesta = x;
      const varia = tasa ? (x.tasa / tasa.tasa - 1) * 100 : 0;
      caja.innerHTML = `<div class="tasa-grande">${VJ.dineroBs(x.tasa)} <small>por USD</small></div>
        <div class="nota" style="margin:4px 0 10px">Fecha: <strong>${esc(x.fecha || 'no indicada')}</strong> · Fuente: ${esc(x.fuente)}${tasa ? ` · Variación: <strong class="${Math.abs(varia) > 10 ? 'alerta-txt' : ''}">${varia >= 0 ? '+' : ''}${varia.toFixed(2)}%</strong>` : ''}</div>
        ${x.fecha && VJ.diasDesde(x.fecha) > 1 ? '<p class="alerta-txt" style="margin:0 0 10px">La fuente devolvió una tasa de hace varios días. Verifícala en el BCV.</p>' : ''}
        <div class="botones"><button class="btn btn-primario" id="usarConsulta">Usar esta tasa</button><button class="btn" id="reintentarTasa">Consultar de nuevo</button></div>`;
    } catch (e) {
      if (!$('#consultaTasa')) return;
      caja.innerHTML = `<p class="alerta-txt" style="margin:0 0 8px">No se pudo consultar automáticamente.</p><p class="nota" style="margin:0 0 10px">${esc(e.message)}</p><button class="btn" id="reintentarTasa">Consultar de nuevo</button>`;
    }
  }
  function aplicarTasa(valor, fecha, fuente) {
    const err = $('#errorTasa');
    if (!(valor > 0)) { err.textContent = 'Escribe una tasa válida, por ejemplo 245,6712.'; return; }
    if (fecha && VJ.diasDesde(fecha) < 0 && VJ.diasDesde(fecha) < -5) { err.textContent = 'La fecha está demasiado adelantada.'; return; }
    if (tasa && Math.abs(valor / tasa.tasa - 1) > 0.25 && !confirm(`La nueva tasa (${VJ.dineroBs(valor)}) difiere más de 25 % de la actual (${VJ.dineroBs(tasa.tasa)}). ¿Es correcta?`)) return;
    const dia = fecha || VJ.hoyISO();
    const previo = (tasa && tasa.historial) || [];
    const historial = [{ fecha: dia, tasa: valor, fuente }, ...previo.filter(h => h.fecha !== dia)];
    tasa = VJ.normalizarTasa({ tasa: valor, fecha: dia, actualizado: new Date().toISOString(), fuente, historial });
    cerrarHojas(); pintarBotonTasa(); renderTabla(); marcarCambios();
    aviso(`Tasa ${VJ.dineroBs(tasa.tasa)} lista. Pulsa “Publicar cambios” para que el catálogo la use.`, 5000);
    // Registro del día en el conector (histórico de tasas)
    if (VJ.urlConector()) VJ.conector('tasa', { clave: claveSesion, tasa: { fecha: dia, tasa: tasa.tasa, fuente } })
      .then(() => aviso('Tasa del día guardada en el histórico.'), err => aviso('La tasa no se pudo guardar en el histórico: ' + err.message, 6000));
  }

  /* =======================================================================
     DESCUENTOS ESPECIALES DEL MES (fase Inventario)
     ======================================================================= */
  const rangosCruzan = (a, b) => (a.desde || '0000') <= (b.hasta || '9999') && (b.desde || '0000') <= (a.hasta || '9999');
  function renderEspecialesAdmin() {
    const cont = $('#listaEspeciales'); if (!cont) return;
    if (!especiales.length) { cont.innerHTML = '<div class="vacio-adm">Aún no hay descuentos especiales. Crea el primero con el botón de arriba.</div>'; return; }
    const orden = { activa: 0, programada: 1, inactiva: 2, vencida: 3 };
    const lista = [...especiales].sort((a, b) => orden[VJ.estadoPromo(a)] - orden[VJ.estadoPromo(b)] || (a.hasta || '').localeCompare(b.hasta || ''));
    cont.innerHTML = `<div class="desplazable" style="max-height:none"><table class="tabla-mini tabla-esp"><thead><tr><th>Producto</th><th class="num">Desc.</th><th class="num">Precio</th><th>Descripción</th><th>Vigencia</th><th>Estado</th><th></th></tr></thead><tbody>
      ${lista.map(e => {
        const p = porId.get(e.producto), est = VJ.estadoPromo(e);
        const fin = p ? Math.round(VJ.centavos(p.precio) * (100 - e.descuento) / 100) / 100 : 0;
        return `<tr data-esp-id="${esc(e.id)}">
          <td>${p ? `<strong>${esc(p.producto)}</strong><br><small>${esc(p.marca)} · ID ${p.id}</small>` : '<span class="alerta-txt">Producto eliminado</span>'}</td>
          <td class="num"><strong class="alerta-txt">-${e.descuento}%</strong></td>
          <td class="num">${p ? `<s>${dinero(p.precio)}</s><br><strong>${dinero(fin)}</strong>` : '—'}</td>
          <td class="desc-esp">${esc(e.descripcion) || '<span class="alerta-txt">Sin descripción</span>'}</td>
          <td>${fechaLarga(e.desde)} → ${fechaLarga(e.hasta)}</td>
          <td><span class="estado ${est}">${ETQ_ESTADO[est]}</span></td>
          <td class="num acciones-esp"><button class="btn btn-mini btn-azul" data-ea="editar">Editar</button><button class="btn btn-mini" data-ea="activar">${e.activo ? 'Desactivar' : 'Activar'}</button><button class="btn btn-mini btn-peligro" data-ea="borrar">Eliminar</button></td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }
  let edEsp = null;
  function abrirEspecial(id, productoId) {
    const e = id ? especiales.find(x => x.id === id) : null;
    const m = mesActual();
    edEsp = e ? { ...e } : { id: '', producto: productoId || 0, descuento: 10, descripcion: '', desde: m.desde, hasta: m.hasta, activo: true };
    edEsp.esNuevo = !e;
    $('#tEspecial').textContent = e ? 'Editar descuento especial' : 'Nuevo descuento especial';
    renderEdEsp(); abrirHoja('#hojaEspecial');
  }
  function renderEdEsp() {
    const e = edEsp, p = e.producto ? porId.get(e.producto) : null;
    $('#formEspecial').innerHTML = `
      <div class="campo"><span>Producto *</span></div>
      ${p ? `<div class="ficha-ro"><strong>${esc(p.producto)}</strong><span>${esc(p.marca)} · ID ${p.id}${p.codigo ? ' · ' + esc(p.codigo) : ''} · Precio ${dinero(p.precio)} · Stock ${p.stock}</span><div><button class="btn btn-mini" data-esp-cambiar>Cambiar producto</button></div></div>`
          : `<div class="selector-productos" style="margin-bottom:12px"><input type="search" id="buscarEspProd" placeholder="Buscar por nombre, marca, código o ID" autocomplete="off"><div class="resultados-sel" id="resultadosEsp"></div></div>`}
      <div class="tres">
        <label class="campo"><span>Descuento % *</span><input data-ee="descuento" value="${e.descuento || ''}" inputmode="decimal" placeholder="10"></label>
        <label class="campo"><span>Desde</span><input type="date" data-ee="desde" value="${esc(e.desde)}"></label>
        <label class="campo"><span>Hasta</span><input type="date" data-ee="hasta" value="${esc(e.hasta)}"></label>
      </div>
      <label class="campo"><span>Descripción del descuento * <small id="cuentaDesc"></small></span><textarea data-ee="descripcion" maxlength="180" rows="3" placeholder="Ej.: Precio especial para bodegas por compras de caja completa.">${esc(e.descripcion)}</textarea><span class="ayuda">Se muestra en el banner del catálogo, aparte de la descripción del producto.</span></label>
      <label class="opcion"><input type="checkbox" data-ee="activo" ${e.activo ? 'checked' : ''}><span>Activo</span></label>
      <div class="campo" style="margin-top:10px"><span>Vista previa del precio</span><div id="eePrecio"></div></div>`;
    actualizarEdEsp();
  }
  function leerEdEsp() {
    const f = $('#formEspecial'), v = k => f.querySelector(`[data-ee="${k}"]`);
    const d = v('descuento').value.trim();
    edEsp.descuento = d ? VJ.parsePorcentaje(d) : NaN;
    edEsp.desde = v('desde').value; edEsp.hasta = v('hasta').value;
    edEsp.descripcion = v('descripcion').value.replace(/\s+/g, ' ').trim();
    edEsp.activo = v('activo').checked;
  }
  function actualizarEdEsp() {
    const f = $('#formEspecial'); const p = edEsp.producto && porId.get(edEsp.producto);
    const d = VJ.parsePorcentaje(f.querySelector('[data-ee="descuento"]').value || '');
    const out = $('#eePrecio');
    if (!p) out.textContent = 'Elige un producto.';
    else if (isNaN(d) || d <= 0 || d > 90) out.textContent = 'Escribe un descuento entre 1 y 90 %.';
    else {
      const fin = Math.round(VJ.centavos(p.precio) * (100 - d) / 100) / 100;
      const sinEste = VJ.precioFinal(p, VJ.indicePromos([...promos, ...VJ.especialesComoPromos(especiales.filter(x => x.id !== edEsp.id))])).descuento;
      out.innerHTML = `<span style="font-size:18px"><s>${dinero(p.precio)}</s> → <strong style="color:var(--rojo-700)">${dinero(fin)}</strong></span>${sinEste > d ? `<br><small class="alerta-txt">Este producto ya tiene ${sinEste}% por otra vía; en el catálogo se aplicará el mayor.</small>` : ''}`;
    }
    $('#cuentaDesc').textContent = `(${f.querySelector('[data-ee="descripcion"]').value.length}/180)`;
  }
  function guardarEspecial() {
    leerEdEsp();
    const e = edEsp;
    if (!e.producto || !porId.has(e.producto)) { aviso('Elige el producto.'); return; }
    if (isNaN(e.descuento) || e.descuento <= 0 || e.descuento > 90) { aviso('El descuento debe estar entre 1 y 90 %.'); return; }
    if (!e.descripcion) { aviso('Escribe la descripción del descuento.'); return; }
    if (e.desde && e.hasta && e.desde > e.hasta) { aviso('La fecha “desde” es posterior a “hasta”.'); return; }
    const choque = especiales.find(x => x.id !== e.id && x.activo && e.activo && x.producto === e.producto && rangosCruzan(x, e));
    if (choque) { aviso('Ese producto ya tiene un descuento especial activo en esas fechas.', 4500); return; }
    if (e.esNuevo) e.id = idUnico('esp-' + e.producto + '-' + (e.desde || 'mes'), especiales);
    const limpio = VJ.normalizarEspeciales([e])[0]; limpio.id = e.id;
    const i = especiales.findIndex(x => x.id === e.id);
    if (i >= 0) especiales[i] = limpio; else especiales.unshift(limpio);
    reindexar(); cerrarHojas(); renderTodo(); marcarCambios();
    aviso('Descuento especial guardado.');
  }

  /* =======================================================================
     VENDEDORES (fase Inventario)
     ======================================================================= */
  function renderVendedoresAdmin() {
    const cont = $('#listaVendedores'); if (!cont) return;
    if (!vendedores.length) { cont.innerHTML = '<div class="vacio-adm">No hay vendedores. Mientras no exista ninguno, el carrito no muestra la opción de descuento de vendedor.</div>'; return; }
    cont.innerHTML = `<div class="desplazable" style="max-height:none"><table class="tabla-mini"><thead><tr><th>Vendedor</th><th class="num">Tope por producto</th><th>Clave</th><th>Estado</th><th></th></tr></thead><tbody>
      ${vendedores.map(v => `<tr data-ven-id="${esc(v.id)}">
        <td><strong>${esc(v.nombre)}</strong></td>
        <td class="num">${v.maxDescuento}%</td>
        <td>${v.hash ? 'Configurada' : '<span class="alerta-txt">Falta</span>'}</td>
        <td><span class="estado ${v.activo ? 'activa' : 'inactiva'}">${v.activo ? 'Activo' : 'Desactivado'}</span></td>
        <td class="num acciones-esp"><button class="btn btn-mini btn-azul" data-va="editar">Editar o cambiar clave</button><button class="btn btn-mini" data-va="activar">${v.activo ? 'Desactivar' : 'Activar'}</button><button class="btn btn-mini btn-peligro" data-va="borrar">Eliminar</button></td>
      </tr>`).join('')}</tbody></table></div>`;
  }
  let edVen = null;
  function abrirVendedor(id) {
    const v = id ? vendedores.find(x => x.id === id) : null;
    edVen = v ? { ...v } : { id: '', nombre: '', maxDescuento: 10, sal: '', hash: '', iter: VJ.ITER_VENDEDOR, activo: true };
    edVen.esNuevo = !v;
    $('#tVendedor').textContent = v ? 'Editar vendedor' : 'Nuevo vendedor';
    $('#formVendedor').innerHTML = `
      <label class="campo"><span>Nombre o alias *</span><input data-ev="nombre" value="${esc(edVen.nombre)}" maxlength="60" autocomplete="off"><span class="ayuda">Aparece en los pedidos con descuento y se publica en vendedores.json. Puedes usar un alias o un código.</span></label>
      <label class="campo"><span>Descuento máximo por producto (%) *</span><input data-ev="max" value="${edVen.maxDescuento}" inputmode="numeric"><span class="ayuda">Entre 1 y 50. El vendedor no podrá pasar de este tope.</span></label>
      <div class="dos">
        <label class="campo"><span>${v ? 'Nueva clave' : 'Clave *'}</span><input type="password" data-ev="clave" autocomplete="new-password" placeholder="Mínimo 6 caracteres"></label>
        <label class="campo"><span>Repite la clave</span><input type="password" data-ev="clave2" autocomplete="new-password"></label>
      </div>
      ${v ? '<p class="nota">Deja la clave vacía para conservar la actual.</p>' : ''}
      <label class="opcion"><input type="checkbox" data-ev="activo" ${edVen.activo ? 'checked' : ''}><span>Activo</span></label>
      <p class="nota" style="margin-top:12px">La clave no se guarda: solo una huella cifrada (PBKDF2). Si el vendedor la olvida, asígnale una nueva aquí.</p>
      <div class="error-clave" id="errorVendedor" aria-live="polite"></div>`;
    abrirHoja('#hojaVendedor');
    setTimeout(() => { const f = $('#formVendedor [data-ev="nombre"]'); f && f.focus(); }, 80);
  }
  async function guardarVendedor() {
    const f = $('#formVendedor'), v = k => f.querySelector(`[data-ev="${k}"]`);
    const err = t => { $('#errorVendedor').textContent = t; };
    const nombre = v('nombre').value.replace(/\s+/g, ' ').trim();
    const max = Math.round(VJ.parseNumero(v('max').value));
    const clave = v('clave').value, clave2 = v('clave2').value;
    if (!nombre) return err('Escribe el nombre o alias.');
    if (isNaN(max) || max < 1 || max > 50) return err('El descuento máximo debe estar entre 1 y 50 %.');
    if (vendedores.some(x => x.id !== edVen.id && VJ.normTexto(x.nombre) === VJ.normTexto(nombre))) return err('Ya existe un vendedor con ese nombre.');
    if (edVen.esNuevo && !clave) return err('Escribe la clave del vendedor.');
    if (clave && clave.length < 6) return err('La clave debe tener al menos 6 caracteres.');
    if (clave !== clave2) return err('Las claves no coinciden.');
    const btn = $('#guardarVendedor'); btn.disabled = true; btn.textContent = 'Cifrando…';
    try {
      if (clave) {
        const otro = await VJ.identificarVendedor(clave, vendedores.filter(x => x.id !== edVen.id), true);
        if (otro) return err('Esa clave ya la usa otro vendedor. Elige una distinta.');
        edVen.sal = VJ.nuevaSal(); edVen.iter = VJ.ITER_VENDEDOR;
        edVen.hash = await VJ.hashClaveVendedor(clave, edVen.sal, edVen.iter);
      }
      edVen.nombre = nombre; edVen.maxDescuento = max; edVen.activo = v('activo').checked;
      if (edVen.esNuevo) edVen.id = idUnico('ven-' + nombre, vendedores);
      const limpio = VJ.normalizarVendedores([edVen])[0]; limpio.id = edVen.id;
      const i = vendedores.findIndex(x => x.id === edVen.id);
      if (i >= 0) vendedores[i] = limpio; else vendedores.push(limpio);
      cerrarHojas(); renderTodo(); marcarCambios();
      aviso(clave ? 'Vendedor guardado. Entrégale su clave en persona.' : 'Vendedor actualizado.', 4000);
    } finally { btn.disabled = false; btn.textContent = 'Guardar vendedor'; }
  }

  /* =======================================================================
     FASE VISUALES: fotos de productos y banners
     ======================================================================= */
  const vistaF = { q: '', cat: '', filtro: '', pag: 1 };
  const POR_PAGINA_FOTOS = 48;
  function renderFotos() {
    const cont = $('#gridFotos'); if (!cont || ROL !== 'visuales') return;
    const conFoto = inv.filter(p => p.imagen).length;
    const pend = inv.filter(p => [p.imagen, ...p.galeria].some(f => pendientes.has(f))).length;
    const repet = fotosRepetidas();
    const k = [['', inv.length, 'Productos'], ['sin-foto', inv.length - conFoto, 'Sin foto'], ['con-foto', conFoto, 'Con foto'], ['repetidas', repet.size, 'Foto repetida'], ['pendientes', pend, 'Sin publicar']];
    $('#kpisFotos').innerHTML = k.map(([f, n, t]) => `<button class="kpi ${(f === 'sin-foto' || f === 'repetidas') && n ? 'alerta' : ''}" data-ffiltro="${f}" aria-pressed="${vistaF.filtro === f}"><b>${n.toLocaleString('es-VE')}</b><span>${t}</span></button>`).join('');
    const terms = VJ.terminosBusqueda(vistaF.q);
    const lista = inv.filter(p => {
      if (terms.length && !terms.every(w => VJ.normTexto(`${p.id} ${p.codigo} ${p.producto} ${p.marca}`).includes(w))) return false;
      if (vistaF.cat && p.categoria !== vistaF.cat) return false;
      if (vistaF.filtro === 'sin-foto' && p.imagen) return false;
      if (vistaF.filtro === 'con-foto' && !p.imagen) return false;
      if (vistaF.filtro === 'repetidas' && !repet.has(p.id)) return false;
      if (vistaF.filtro === 'pendientes' && ![p.imagen, ...p.galeria].some(f => pendientes.has(f))) return false;
      return true;
    }).sort((a, b) => (a.imagen ? 1 : 0) - (b.imagen ? 1 : 0) || a.producto.localeCompare(b.producto, 'es'));
    const paginas = Math.max(1, Math.ceil(lista.length / POR_PAGINA_FOTOS));
    vistaF.pag = Math.min(vistaF.pag, paginas);
    const ini = (vistaF.pag - 1) * POR_PAGINA_FOTOS;
    cont.innerHTML = lista.slice(ini, ini + POR_PAGINA_FOTOS).map(p => {
      const src = srcVista(p.imagen), n = [p.imagen, ...p.galeria].filter(Boolean).length;
      const pendiente = [p.imagen, ...p.galeria].some(f => pendientes.has(f));
      return `<article class="foto-card ${pendiente ? 'pendiente' : ''}${repet.has(p.id) ? ' repetida' : ''}" data-id="${p.id}">
        <button class="foto-zona ${src ? 'tiene' : ''}" data-subir title="Clic o arrastra una foto aquí">${src ? `<img src="${esc(src)}" alt="${esc(p.producto)}" loading="lazy">` : `<span>${ICONOS.foto}Subir foto</span>`}${n > 1 ? `<span class="cuenta">${n} fotos</span>` : ''}</button>
        <div class="foto-info"><strong>${esc(p.producto)}</strong><small>${esc(p.marca)} · ID ${p.id}${p.codigo ? ' · ' + esc(p.codigo) : ''}</small>${repet.has(p.id) ? `<small class="alerta-txt">Misma foto que ID ${repet.get(p.id).join(', ')}</small>` : ''}${pendiente ? '<small class="alerta-txt">Sin publicar</small>' : ''}</div>
        <div class="botones"><button class="btn btn-mini btn-azul" data-subir>${src ? 'Cambiar' : 'Subir'}</button><button class="btn btn-mini" data-galeria>Galería</button></div>
      </article>`;
    }).join('') || '<div class="vacio-adm" style="grid-column:1/-1">No hay productos con estos filtros.</div>';
    $('#infoFotos').textContent = lista.length ? `${ini + 1}–${Math.min(ini + POR_PAGINA_FOTOS, lista.length)} de ${lista.length.toLocaleString('es-VE')}` : '';
    const nav = $('#pagFotos');
    if (paginas <= 1) { nav.innerHTML = ''; return; }
    const p = vistaF.pag, nums = [...new Set([1, p - 1, p, p + 1, paginas])].filter(x => x >= 1 && x <= paginas).sort((a, b) => a - b);
    let h = `<button data-pagf="${p - 1}" ${p <= 1 ? 'disabled' : ''}>‹</button>`, prev = 0;
    for (const x of nums) { if (x - prev > 1) h += '<span class="puntos">…</span>'; h += `<button data-pagf="${x}" ${x === p ? 'aria-current="page"' : ''}>${x}</button>`; prev = x; }
    nav.innerHTML = h + `<button data-pagf="${p + 1}" ${p >= paginas ? 'disabled' : ''}>›</button>`;
  }
  function renderBanners() {
    const cont = $('#listaBanners'); if (!cont || ROL !== 'visuales') return;
    if (!promos.length) { cont.innerHTML = '<div class="vacio-adm">No hay promociones. Las crea la fase Inventario; cuando existan aparecerán aquí para cargar su banner.</div>'; return; }
    const orden = { activa: 0, programada: 1, inactiva: 2, vencida: 3 };
    cont.innerHTML = [...promos].sort((a, b) => orden[VJ.estadoPromo(a)] - orden[VJ.estadoPromo(b)]).map(p => {
      const est = VJ.estadoPromo(p);
      const pc = srcVista(p.imagen), mv = srcVista(p.imagenMovil);
      return `<article class="promo-card" data-banner-promo="${esc(p.id)}">
        <div class="info">
          <h3>${esc(p.titulo || p.id)}</h3>
          <div><span class="estado ${est}">${ETQ_ESTADO[est]}</span> · ${fechaLarga(p.desde)} → ${fechaLarga(p.hasta)}</div>
          <div class="campo" style="margin:8px 0 0"><span>Computador (1600 × 460 px)</span></div>
          <div class="banner-prev">${pc ? `<img src="${esc(pc)}" alt="">` : 'Sin imagen: se muestra el banner de texto'}</div>
          <div class="botones"><label class="btn btn-mini btn-azul" style="display:inline-grid;place-items:center">${pc ? 'Cambiar' : 'Subir'} imagen<input type="file" accept="image/*" hidden data-banner="pc"></label>${pc ? '<button class="btn btn-mini btn-peligro" data-quitar-banner="pc">Quitar</button>' : ''}</div>
          <div class="campo" style="margin:10px 0 0"><span>Teléfono (opcional, 1080 × 810 px)</span></div>
          <div class="banner-prev movil">${mv ? `<img src="${esc(mv)}" alt="">` : 'Usa la de computador'}</div>
          <div class="botones"><label class="btn btn-mini" style="display:inline-grid;place-items:center">${mv ? 'Cambiar' : 'Subir'} imagen móvil<input type="file" accept="image/*" hidden data-banner="movil"></label>${mv ? '<button class="btn btn-mini btn-peligro" data-quitar-banner="movil">Quitar</button>' : ''}</div>
        </div>
      </article>`;
    }).join('');
  }

  /* =======================================================================
     EXCEL: lectura y emparejamiento
     ======================================================================= */
  const SINONIMOS = {
    id: ['id', 'idinterno', 'iddigimarket'],
    codigo: ['codigo', 'cod', 'codproducto', 'codigoproducto', 'codigointerno', 'sku', 'referencia', 'ref', 'codart', 'codigoarticulo'],
    producto: ['nombredealmacen', 'nombrealmacen', 'producto', 'productos', 'product', 'nombre', 'nombredelproducto', 'nombreproducto', 'articulo', 'nombrearticulo'],
    comercial: ['nombrecomercial', 'nombrepublico', 'nombreparaelcliente'],
    descripcion: ['descripcion', 'descripciondelproducto', 'descripcionproducto', 'descripcionlarga', 'detalle', 'detalles', 'descripcioncomercial', 'descripcionparaelcliente'],
    descripcionAlmacen: ['descripciondealmacen', 'descripcionalmacen', 'descripciondeinventario', 'descripciondelinventario', 'descripcioninventario'],
    marca: ['marca', 'brand', 'unidaddenegocio', 'unidadnegocio', 'fabricante', 'proveedor', 'laboratorio'],
    unidadAlmacen: ['unidaddealmacen', 'unidadalmacen', 'medidadealmacen'],
    unidad: ['unidad', 'unid', 'um', 'unidadmedida', 'unidaddemedida', 'unidaddeventa', 'empaque', 'presentacion'],
    sublinea: ['sublinea', 'sublineas', 'subcategoria', 'subfamilia', 'subgrupo'],
    categoria: ['categoria', 'category', 'departamento', 'rubro', 'familia', 'linea', 'grupo'],
    precio: ['precio', 'price', 'preciousd', 'preciounitario', 'preciodeventa', 'precioventa', 'pvp', 'precioref', 'preciodolares', 'preciounitariousd', 'preciounit', 'preciobase', 'precio1'],
    descuento: ['descuento', 'desc', 'descuentoporcentaje', 'porcentajedescuento', 'porcentaje', 'dcto', 'dto', 'off', 'descuentomes', 'descuentodelmes'],
    stock: ['stock', 'cantidad', 'existencia', 'existencias', 'inventario', 'qty', 'disponible', 'cantidaddisponible', 'unidades', 'cant'],
    modulo: ['modulo', 'module', 'almacen', 'deposito', 'ubicacion'],
    imagen: ['imagen', 'image', 'foto', 'urlimagen', 'imagenurl', 'img', 'urlfoto'],
    destacado: ['destacado', 'featured']
  };
  const normCab = h => VJ.normTexto(h).toLowerCase().replace(/[^a-z0-9]/g, '');
  function mapearColumnas(cabecera, soloPresentacion) {
    const norm = cabecera.map(normCab);
    const mapa = {};
    for (const [campo, sins] of Object.entries(SINONIMOS)) {
      const i = norm.findIndex((h, idx) => sins.includes(h) && !Object.values(mapa).includes(idx));
      if (i >= 0) mapa[campo] = i;
    }
    // "Precio …" genérico, evitando columnas de costo u oferta
    if (mapa.precio == null) {
      const i = norm.findIndex((h, idx) => h.startsWith('precio') && !/oferta|promo|desc|anterior|costo|compra/.test(h) && !Object.values(mapa).includes(idx));
      if (i >= 0) mapa.precio = i;
    }
    // Algunos inventarios llaman «Descripción» al nombre de almacén.
    if (!soloPresentacion && mapa.producto == null) {
      const campo = mapa.descripcionAlmacen != null ? 'descripcionAlmacen' : 'descripcion';
      if (mapa[campo] != null && !['descripcioncomercial', 'descripcionparaelcliente'].includes(norm[mapa[campo]])) {
        mapa.producto = mapa[campo]; delete mapa[campo];
      }
    }
    return mapa;
  }
  async function leerHojaExcel(file, soloPresentacion = false) {
    if (typeof XLSX === 'undefined') throw new Error('La librería de Excel aún está cargando; intenta de nuevo en unos segundos.');
    const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' });
    let mejor = null;
    for (const nombre of wb.SheetNames) {
      const ws = wb.Sheets[nombre];
      if (!ws['!ref']) continue;
      const desfase = XLSX.utils.decode_range(ws['!ref']).s.r; // fila real de Excel donde empieza el rango
      const filas = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: true, blankrows: true });
      for (let i = 0; i < Math.min(30, filas.length); i++) {
        const mapa = mapearColumnas(filas[i].map(String), soloPresentacion);
        const puntos = Object.keys(mapa).length + (mapa.producto != null || mapa.codigo != null || mapa.id != null ? 3 : 0);
        if (Object.keys(mapa).length >= 2 && (!mejor || puntos > mejor.puntos)) mejor = { hoja: nombre, filaCab: i + desfase, cabecera: filas[i].map(String), mapa, filas: filas.slice(i + 1), puntos };
      }
    }
    if (!mejor) throw new Error('No se encontró una fila de encabezados reconocible (producto, código, precio, cantidad…).');
    return mejor;
  }
  function buscarCoincidencia(fila, indices) {
    const codigo = VJ.claveCodigo(fila.codigo || '');
    const modulo = VJ.normTexto(fila.modulo || '');
    const mismoModulo = p => !modulo || !p.modulo || VJ.normTexto(p.modulo) === modulo;
    const id = fila.id && indices.porId.get(Number(fila.id));
    if (id) {
      if (!mismoModulo(id) || (codigo && id.codigo && codigo !== VJ.claveCodigo(id.codigo)))
        return { error: 'El ID no corresponde al módulo y código de la ficha.' };
      return { p: id, por: 'ID' };
    }
    if (codigo) {
      const candidatos = (indices.porCodigo.get(codigo) || []).filter(mismoModulo);
      if (candidatos.length > 1) return { error: 'Código repetido. Indica el módulo o el ID.' };
      if (candidatos.length === 1) {
        if (fila.id) return { error: 'El código pertenece a otro ID.' };
        return { p: candidatos[0], por: 'código' };
      }
    }
    if (!fila.producto) return null;
    const nombres = (indices.porNombre.get(VJ.normTexto(fila.producto)) || []).filter(mismoModulo);
    const marca = VJ.normTexto(fila.marca || '');
    const opciones = nombres.filter(p => (!codigo || !p.codigo || codigo === VJ.claveCodigo(p.codigo)) &&
      (!marca || !p.marca || marca === VJ.normTexto(p.marca)));
    if (opciones.length > 1 || (opciones.length && fila.id) || (nombres.length && !opciones.length))
      return { error: 'Revisa la descripción, la marca y el código del inventario. Si es el mismo producto, comprueba su ID.' };
    if (opciones.length === 1) return { p: opciones[0], por: marca ? 'nombre y marca' : 'nombre' };
    return null;
  }
  function indicesInventario() {
    const porCodigo = new Map(), porNombre = new Map();
    for (const p of inv) {
      if (p.codigo) { const k = VJ.claveCodigo(p.codigo); porCodigo.set(k, [...(porCodigo.get(k) || []), p]); }
      const n = VJ.normTexto(p.nombreAlmacen || p.producto); porNombre.set(n, [...(porNombre.get(n) || []), p]);
    }
    return { porId, porCodigo, porNombre };
  }
  function categoriaDesdeTexto(t, nombre) {
    const n = VJ.normTexto(t);
    if (n) { const c = CATEGORIAS.find(c => VJ.normTexto(c.nombre) === n || VJ.normTexto(c.id) === n); if (c) return c.id; }
    return VJ.clasificar(nombre);
  }

  /* ---------- Importación de productos ---------- */
  let planImport = null, lecturaImport = 0;
  async function analizarImport(file) {
    const lectura = ++lecturaImport;
    planImport = null;
    const vistaEl = $('#vistaImport');
    vistaEl.innerHTML = '<p class="nota">Leyendo archivo…</p>';
    const modo = $('input[name="modoImport"]:checked').value;
    let hoja;
    try {
      hoja = await leerHojaExcel(file, modo === 'presentacion');
    } catch (e) {
      if (lectura === lecturaImport) vistaEl.innerHTML = `<p class="nota alerta-txt">${esc(e.message)}</p>`;
      return;
    }
    if (lectura !== lecturaImport) return;
    const m = hoja.mapa;
    const celda = (f, campo) => m[campo] != null ? f[m[campo]] : undefined;
    const ind = indicesInventario();
    const plan = { modo, recategorizar: $('#recategorizar').checked, vuelven: 0, actualizar: [], nuevos: [], ignorados: [], errores: [], duplicadosArchivo: [], cambiosPrecio: [], nombresCambian: [], tocados: new Set(), hoja };
    const vistosArchivo = new Map();
    hoja.filas.forEach((f, i) => {
      const nFila = hoja.filaCab + i + 2;
      const fila = {
        id: celda(f, 'id'), codigo: celda(f, 'codigo') != null ? String(celda(f, 'codigo')).trim() : undefined,
        producto: celda(f, 'producto') != null ? String(celda(f, 'producto')).replace(/\s+/g, ' ').trim() : undefined,
        marca: celda(f, 'marca') != null ? String(celda(f, 'marca')).replace(/\s+/g, ' ').trim() : undefined,
        modulo: celda(f, 'modulo') != null ? String(celda(f, 'modulo')).trim() : ''
      };
      if (!fila.producto && !fila.codigo && !fila.id) return; // fila vacía
      const clave = fila.id ? 'id:' + fila.id : fila.codigo ? 'c:' + VJ.claveModuloCodigo(fila.modulo, fila.codigo) : 'n:' + [fila.modulo, fila.producto, fila.marca].map(VJ.normTexto).join('|');
      if (vistosArchivo.has(clave)) { plan.duplicadosArchivo.push({ fila: nFila, texto: fila.producto || fila.codigo, primera: vistosArchivo.get(clave) }); return; }
      vistosArchivo.set(clave, nFila);
      const cambios = {};
      const comercial = String(celda(f, 'comercial') || '').replace(/\s+/g, ' ').trim();
      const unidad = String(celda(f, 'unidad') || '').trim().toUpperCase().slice(0, 20);
      const descripcion = String(celda(f, 'descripcion') || '').trim();
      const hit = buscarCoincidencia(fila, ind);
      if (hit?.error) { plan.errores.push({ fila: nFila, texto: fila.producto || fila.codigo || fila.id, motivo: hit.error, conflicto: true }); return; }
      if (modo === 'presentacion') {
        if (descripcion) cambios.descripcion = descripcion;
        if (!hit || (hit.por !== 'ID' && hit.por !== 'código') ||
            (fila.id && Number(fila.id) !== hit.p.id)) {
          plan.errores.push({ fila: nFila, texto: fila.id || fila.codigo || fila.producto, motivo: 'Revisa el ID o el módulo y código del catálogo.' }); return;
        }
        if (plan.tocados.has(hit.p.id)) { plan.duplicadosArchivo.push({ fila: nFila, texto: hit.p.producto, primera: 'otra fila del mismo producto' }); return; }
        plan.tocados.add(hit.p.id);
        if (unidad && unidad !== hit.p.unidad) {
          cambios.unidadAlmacen = hit.p.unidadAlmacen ?? hit.p.unidad;
          cambios.unidad = unidad;
          cambios.unidadManual = true;
        }
        if (comercial) Object.assign(cambios, nombresProducto(hit.p.nombreAlmacen || hit.p.producto, comercial));
        if (Object.keys(cambios).some(k => cambios[k] !== hit.p[k])) plan.actualizar.push({ id: hit.p.id, cambios, por: hit.por });
        return;
      }
      if (m.precio != null) {
        const n = VJ.parseNumero(celda(f, 'precio'));
        if (isNaN(n) || n < 0) { plan.errores.push({ fila: nFila, texto: fila.producto || fila.codigo, motivo: `precio no válido (“${celda(f, 'precio')}”)` }); return; }
        cambios.precio = Math.round(n * 100) / 100;
      }
      if (m.stock != null) { const n = VJ.parseNumero(celda(f, 'stock')); cambios.stock = isNaN(n) || n < 0 ? 0 : Math.floor(n); }
      if (m.descuento != null) { const raw = celda(f, 'descuento'); const n = String(raw).trim() === '' ? 0 : VJ.parsePorcentaje(raw); if (!isNaN(n)) cambios.descuento = VJ.limitarDescuento(n); }
      if (m.marca != null) cambios.marca = fila.marca;
      if (m.modulo != null) cambios.modulo = String(celda(f, 'modulo')).trim();
      const sub = m.sublinea != null ? String(celda(f, 'sublinea') ?? '').trim() : '';
      if (m.sublinea != null) cambios.sublinea = sub;
      if (m.codigo != null && fila.codigo) cambios.codigo = fila.codigo;
      if (m.imagen != null && String(celda(f, 'imagen')).trim()) { const u = VJ.urlSegura(String(celda(f, 'imagen')).trim()); if (u) cambios.imagen = u; }
      if (m.destacado != null) cambios.destacado = /^(si|sí|x|1|true|verdadero)$/i.test(String(celda(f, 'destacado')).trim());
      // Una carga regular actualiza el texto de origen y respeta el texto elegido para el cliente.
      const origen = m.descripcionAlmacen != null ? String(celda(f, 'descripcionAlmacen') || '').trim() : descripcion;
      if (origen) cambios.descripcionAlmacen = origen;
      if (!hit || !descripcionPersonalizada(hit.p)) {
        const detalle = m.descripcionAlmacen != null && descripcion ? descripcion : origen;
        if (detalle) cambios.descripcion = detalle;
      }
      if (hit) {
        if (plan.tocados.has(hit.p.id)) { plan.duplicadosArchivo.push({ fila: nFila, texto: fila.producto || fila.codigo, primera: 'otra fila con el mismo producto' }); return; }
        plan.tocados.add(hit.p.id);
        if (modo === 'solo-existentes') {
          const valores = {};
          if (cambios.precio != null) valores.precio = cambios.precio;
          if (cambios.stock != null) valores.stock = cambios.stock;
          if (valores.precio != null && valores.precio !== hit.p.precio) plan.cambiosPrecio.push({ p: hit.p, antes: hit.p.precio, despues: valores.precio });
          plan.actualizar.push({ id: hit.p.id, cambios: valores, por: hit.por });
          return;
        }
        const anterior = hit.p.nombreAlmacen || hit.p.producto;
        if (comercial || (fila.producto && fila.producto !== anterior)) {
          Object.assign(cambios, nombresProducto(fila.producto || anterior, hit.p.nombreAlmacen ? hit.p.producto : comercial));
          if (fila.producto && fila.producto !== anterior) plan.nombresCambian.push({ id: hit.p.id, antes: anterior, despues: fila.producto, por: hit.por });
        }
        if (m.categoria != null && String(celda(f, 'categoria')).trim()) cambios.categoria = categoriaDesdeTexto(celda(f, 'categoria'), fila.producto || hit.p.producto);
        else if (sub && plan.recategorizar) cambios.categoria = VJ.categoriaPorSublinea(sub, fila.producto || hit.p.producto);
        const medida = m.unidadAlmacen == null ? unidad : String(celda(f, 'unidadAlmacen') || '').trim().toUpperCase();
        if (medida) {
          cambios.unidadAlmacen = medida;
          cambios.unidad = hit.p.unidadManual ? hit.p.unidad : VJ.unidadDeInventario({ ...hit.p, ...cambios }, medida);
        }
        if (plan.modo === 'agotar' && hit.p.stock === 0 && cambios.stock > 0) plan.vuelven++;
        if (cambios.precio != null && cambios.precio !== hit.p.precio) plan.cambiosPrecio.push({ p: hit.p, antes: hit.p.precio, despues: cambios.precio });
        plan.actualizar.push({ id: hit.p.id, cambios, por: hit.por });
      } else {
        if (!fila.producto) { plan.errores.push({ fila: nFila, texto: fila.codigo || fila.id, motivo: 'no coincide con ningún producto y no trae nombre' }); return; }
        if (modo === 'solo-existentes') { plan.ignorados.push({ fila: nFila, texto: fila.producto }); return; }
        if (fila.codigo && (ind.porCodigo.get(VJ.claveCodigo(fila.codigo)) || []).some(p => VJ.normTexto(p.modulo) === VJ.normTexto(fila.modulo))) { plan.errores.push({ fila: nFila, texto: fila.producto, motivo: 'el código ya existe en otro producto' }); return; }
        const cat = m.categoria != null && String(celda(f, 'categoria')).trim() ? categoriaDesdeTexto(celda(f, 'categoria'), fila.producto) : VJ.categoriaPorSublinea(sub, fila.producto);
        const nuevo = { ...cambios, ...nombresProducto(fila.producto, comercial), marca: fila.marca || '', codigo: fila.codigo || '', categoria: cat };
        nuevo.unidadAlmacen = m.unidadAlmacen == null ? unidad : String(celda(f, 'unidadAlmacen') || '').trim().toUpperCase();
        nuevo.unidad = VJ.unidadDeInventario(nuevo, nuevo.unidadAlmacen);
        plan.nuevos.push(VJ.normalizarProducto(nuevo));
      }
    });
    plan.eliminar = modo === 'reemplazar' ? inv.filter(p => !plan.tocados.has(p.id)) : [];
    plan.agotar = modo === 'agotar' ? inv.filter(p => !plan.tocados.has(p.id) && p.stock > 0) : [];
    plan.formatoInventario = ['codigo', 'producto', 'precio', 'stock', 'modulo', 'sublinea'].every(k => m[k] != null);
    plan.bloqueado = plan.errores.some(e => e.conflicto) && ['agotar', 'reemplazar'].includes(modo);
    planImport = plan;
    renderPlanImport();
  }
  function renderPlanImport() {
    const p = planImport, m = p.hoja.mapa;
    const etiquetas = { id: 'ID', codigo: 'Código', producto: 'Producto de almacén', comercial: 'Nombre comercial', descripcion: 'Descripción', descripcionAlmacen: 'Descripción de inventario', marca: 'Marca', categoria: 'Categoría', precio: 'Precio', descuento: 'Descuento', stock: 'Stock', modulo: 'Módulo', unidad: 'Unidad', unidadAlmacen: 'Unidad de almacén', sublinea: 'Sublínea', imagen: 'Imagen', destacado: 'Destacado' };
    const columnasVisibles = p.modo === 'presentacion'
      ? ['id', 'modulo', 'codigo', 'comercial', 'unidad', 'descripcion']
      : Object.keys(etiquetas);
    const cols = columnasVisibles.map(k => [k, etiquetas[k]]).map(([k, t]) => m[k] != null ? `<span>${t} ← “${esc(p.hoja.cabecera[m[k]])}”</span>` : (p.modo !== 'presentacion' && ['producto', 'precio'].includes(k) ? `<span class="falta">${t}: no encontrada</span>` : '')).join('');
    const grandes = p.cambiosPrecio.filter(c => c.antes > 0 && (c.despues > c.antes * 2 || c.despues < c.antes / 2));
    const conflictos = p.bloqueado;
    const vinculados = p.actualizar.filter(x => textosPersonalizados(porId.get(x.id)));
    const sospecha = p.actualizar.length > 10 && p.nombresCambian.length > p.actualizar.length * 0.3;
    const lista = (arr, fn, max = 200) => `<div class="desplazable"><table class="tabla-mini"><tbody>${arr.slice(0, max).map(fn).join('')}</tbody></table></div>${arr.length > max ? `<p class="nota">…y ${arr.length - max} más.</p>` : ''}`;
    $('#vistaImport').innerHTML = `
      ${p.formatoInventario ? '<p class="formato-ok">✓ Formato reconocido: <strong>Inventario General</strong> (Módulo, Código, Productos, Unidad, Stock, Precio, Unidad de Negocio, Sublínea).</p>' : ''}
      <p class="nota">Hoja <strong>${esc(p.hoja.hoja)}</strong>, encabezados en la fila ${p.hoja.filaCab + 1}.</p>
      <div class="mapa-cols">${cols}</div>
      ${conflictos ? '<p class="alerta-txt">Corrige las coincidencias dudosas y vuelve a cargar el archivo para evitar agotar o eliminar productos por error.</p>' : ''}
      ${sospecha ? `<p class="alerta-txt">⚠ Muchos productos cambian de nombre al emparejarlos por ID o código. Puede que el archivo sea de otro catálogo o que las columnas estén corridas. Revisa antes de aplicar.</p>` : ''}
      ${grandes.length ? `<p class="alerta-txt">⚠ ${grandes.length} precios cambian más del doble o a menos de la mitad. Revisa que la columna de precio sea la correcta.</p>` : ''}
      <div class="resumen-import">
        <div><b>${p.actualizar.length}</b><span>se actualizan</span></div>
        <div><b>${p.cambiosPrecio.length}</b><span>cambian de precio</span></div>
        <div><b>${p.nuevos.length}</b><span>productos nuevos</span></div>
        ${p.modo === 'agotar' ? `<div><b>${p.agotar.length}</b><span>quedan agotados (stock 0)</span></div>` : ''}
        ${p.vuelven ? `<div><b>${p.vuelven}</b><span>vuelven a tener stock</span></div>` : ''}
        ${p.modo === 'reemplazar' ? `<div class="rojo"><b>${p.eliminar.length}</b><span>se eliminan</span></div>` : ''}
        ${p.ignorados.length ? `<div><b>${p.ignorados.length}</b><span>nuevos ignorados</span></div>` : ''}
        <div class="${p.duplicadosArchivo.length ? 'rojo' : ''}"><b>${p.duplicadosArchivo.length}</b><span>filas repetidas (se omiten)</span></div>
        <div class="${p.errores.length ? 'rojo' : ''}"><b>${p.errores.length}</b><span>filas con error</span></div>
      </div>
      ${p.modo !== 'presentacion' && vinculados.length ? `<details class="mas"><summary>Textos personalizados que se conservan (${vinculados.length})</summary>${lista(vinculados, x => {
        const prod = { ...porId.get(x.id), ...x.cambios };
        return `<tr><td>ID ${prod.id} · ${esc(x.por)}</td><td>${esc(prod.nombreAlmacen || prod.producto)}</td><td>${esc(prod.producto)}</td><td>${esc(prod.descripcion)}</td></tr>`;
      })}</details>` : ''}
      ${p.modo === 'presentacion' && p.actualizar.length ? `<details class="mas" open><summary>Presentación que verá el cliente</summary>${lista(p.actualizar, x => {
        const prod = { ...porId.get(x.id), ...x.cambios };
        return `<tr><td>ID ${prod.id}</td><td>${esc(prod.producto)}</td><td>${esc(VJ.nombreUnidad(prod.unidad) || 'Por confirmar')}</td><td>${esc(prod.descripcion)}</td></tr>`;
      })}</details>` : ''}
      ${p.cambiosPrecio.length ? `<details class="mas" ${grandes.length ? 'open' : ''}><summary>Cambios de precio (${p.cambiosPrecio.length})</summary>${lista(p.cambiosPrecio.sort((a, b) => Math.abs(b.despues - b.antes) / (b.antes || 1) - Math.abs(a.despues - a.antes) / (a.antes || 1)), c => `<tr><td>${esc(c.p.producto)}</td><td class="num">${dinero(c.antes)}</td><td class="num ${c.despues > c.antes ? 'sube' : 'baja'}">${dinero(c.despues)}</td></tr>`)}</details>` : ''}
      ${p.nombresCambian.length ? `<details class="mas"><summary>Nombres que cambian (${p.nombresCambian.length})</summary>${lista(p.nombresCambian, c => `<tr><td>ID ${c.id}</td><td>${esc(c.antes)}</td><td>→ ${esc(c.despues)}</td></tr>`)}</details>` : ''}
      ${p.nuevos.length ? `<details class="mas"><summary>Productos nuevos (${p.nuevos.length})</summary>${lista(p.nuevos, n => `<tr><td>${esc(n.codigo)}</td><td>${esc(n.producto)}</td><td>${esc(n.marca)}</td><td>${esc(nombreCategoria(n.categoria))}${n.sublinea ? ' · ' + esc(n.sublinea) : ''}</td><td class="num">${dinero(n.precio)}</td><td class="num">${n.stock}</td></tr>`)}</details>` : ''}
      ${p.agotar.length ? `<details class="mas"><summary>Quedarán agotados (${p.agotar.length}): no vienen en el archivo</summary>${lista(p.agotar, n => `<tr><td>${esc(n.producto)}</td><td>${esc(n.marca)}</td><td class="num">stock ${n.stock} → 0</td><td>${n.imagen ? 'conserva su foto' : ''}</td></tr>`)}</details>` : ''}
      ${p.eliminar.length ? `<details class="mas"><summary>Se eliminarán (${p.eliminar.length})</summary>${lista(p.eliminar, n => `<tr><td>${esc(n.producto)}</td><td>${esc(n.marca)}</td></tr>`)}</details>` : ''}
      ${p.duplicadosArchivo.length ? `<details class="mas"><summary>Filas repetidas en el archivo (${p.duplicadosArchivo.length})</summary>${lista(p.duplicadosArchivo, d => `<tr><td>Fila ${d.fila}</td><td>${esc(d.texto)}</td><td>repite la fila ${esc(d.primera)}</td></tr>`)}</details>` : ''}
      ${p.errores.length ? `<details class="mas" open><summary>Filas con error (${p.errores.length})</summary>${lista(p.errores, d => `<tr><td>Fila ${d.fila}</td><td>${esc(d.texto)}</td><td class="alerta-txt">${esc(d.motivo)}</td></tr>`)}</details>` : ''}
      <div class="botones" style="margin-top:12px">
        <button class="btn btn-primario" id="aplicarImport" ${conflictos || (p.modo === 'presentacion' ? !p.actualizar.length : m.producto == null && m.codigo == null && m.id == null) ? 'disabled' : ''}>Aplicar al panel</button>
        <button class="btn" id="cancelarImport">Cancelar</button>
      </div>
      <p class="nota" style="margin-top:8px">Aplicar no publica: después revisa y pulsa “Publicar cambios”.</p>`;
  }
  function aplicarImport() {
    const p = planImport; if (!p || p.bloqueado) return;
    if (p.eliminar.length && !confirm(`Se eliminarán ${p.eliminar.length} productos que no están en el archivo. ¿Continuar?`)) return;
    for (const x of p.agotar) { const prod = porId.get(x.id); if (prod) { prod.stock = 0; editados.add(x.id); } }
    for (const u of p.actualizar) {
      const prod = porId.get(u.id); if (!prod) continue;
      Object.assign(prod, u.cambios); editados.add(u.id);
    }
    let sig = siguienteId();
    for (const n of p.nuevos) { n.id = sig++; inv.push(n); nuevos.add(n.id); }
    if (p.eliminar.length) {
      const set = new Set(p.eliminar.map(x => x.id));
      inv = inv.filter(x => !set.has(x.id));
      promos.forEach(pr => { pr.productos = pr.productos.filter(id => !set.has(id)); });
    }
    inv = VJ.normalizarInventario(inv).productos;
    reindexar(); planImport = null; $('#vistaImport').innerHTML = ''; $('#excelProductos').value = '';
    renderTodo(); marcarCambios();
    aviso(`Listo: ${p.actualizar.length} actualizados, ${p.nuevos.length} nuevos${p.agotar.length ? ', ' + p.agotar.length + ' quedaron agotados' : ''}${p.eliminar.length ? ', ' + p.eliminar.length + ' eliminados' : ''}. Revisa y publica.`, 6000);
    activarTab('productos');
  }
  function exportarExcel() {
    if (typeof XLSX === 'undefined') { aviso('La librería de Excel aún está cargando.'); return; }
    const filas = inv.map(p => ({ ID: p.id, 'Módulo': p.modulo, 'Código': p.codigo, Productos: p.nombreAlmacen || p.producto, 'Nombre comercial': p.nombreAlmacen ? p.producto : '', Unidad: p.unidad, 'Unidad de almacén': p.unidadAlmacen ?? p.unidad, Stock: p.stock, Precio: p.precio, 'Unidad de Negocio': p.marca, 'Sublínea': p.sublinea, 'Categoría': nombreCategoria(p.categoria), ...(tasa ? { ['Precio final Bs (tasa ' + tasa.fecha + ')']: VJ.bolivares(VJ.precioFinal(p, idxPromos).final, tasa.tasa) } : {}), 'Descuento %': p.descuento, Destacado: p.destacado ? 'sí' : '', Imagen: p.imagen, 'Descripción de inventario': p.descripcionAlmacen || '', 'Descripción': p.descripcion }));
    const ws = XLSX.utils.json_to_sheet(filas);
    ws['!cols'] = [{ wch: 6 }, { wch: 13 }, { wch: 13 }, { wch: 48 }, { wch: 44 }, { wch: 13 }, { wch: 8 }, { wch: 9 }, { wch: 24 }, { wch: 24 }, { wch: 20 }, { wch: 14 }, { wch: 11 }, { wch: 10 }, { wch: 30 }, { wch: 40 }];
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Productos');
    XLSX.writeFile(wb, `catalogo-digimarket-${VJ.hoyISO()}.xlsx`);
  }

  /* ---------- Descuentos desde Excel ---------- */
  let planDesc = null;
  async function analizarDescuentos(file) {
    const vistaEl = $('#vistaDescuentos');
    let hoja;
    try { hoja = await leerHojaExcel(file); } catch (e) { vistaEl.innerHTML = `<p class="nota alerta-txt">${esc(e.message)}</p>`; return; }
    if (hoja.mapa.descuento == null) { vistaEl.innerHTML = '<p class="nota alerta-txt">No se encontró una columna de descuento (descuento, desc, %, dcto…).</p>'; return; }
    const ind = indicesInventario(), m = hoja.mapa;
    const ok = [], sin = [], invalidos = [], vistos = new Set();
    hoja.filas.forEach((f, i) => {
      const fila = { modulo: m.modulo != null ? String(f[m.modulo]).trim() : '', id: m.id != null ? f[m.id] : undefined, codigo: m.codigo != null ? String(f[m.codigo]).trim() : '', producto: m.producto != null ? String(f[m.producto]).trim() : '', marca: m.marca != null ? String(f[m.marca]).trim() : undefined };
      if (!fila.id && !fila.codigo && !fila.producto) return;
      const d = VJ.parsePorcentaje(f[m.descuento]);
      if (isNaN(d) || d < 0 || d > 90) { invalidos.push({ fila: hoja.filaCab + i + 2, texto: fila.producto || fila.codigo, valor: f[m.descuento] }); return; }
      const hit = buscarCoincidencia(fila, ind);
      if (!hit?.p) { sin.push({ fila: hoja.filaCab + i + 2, texto: fila.producto || fila.codigo || fila.id }); return; }
      if (vistos.has(hit.p.id)) return; vistos.add(hit.p.id);
      ok.push({ p: hit.p, d: VJ.limitarDescuento(d), por: hit.por });
    });
    planDesc = { ok, sin, invalidos };
    vistaEl.innerHTML = `
      <div class="resumen-import"><div><b>${ok.length}</b><span>productos encontrados</span></div><div class="${sin.length ? 'rojo' : ''}"><b>${sin.length}</b><span>sin coincidencia</span></div><div class="${invalidos.length ? 'rojo' : ''}"><b>${invalidos.length}</b><span>descuentos no válidos</span></div></div>
      <div class="desplazable"><table class="tabla-mini"><thead><tr><th>Producto</th><th>Emparejado por</th><th class="num">Precio</th><th class="num">Desc.</th><th class="num">Final</th></tr></thead><tbody>
      ${ok.slice(0, 300).map(o => `<tr><td>${esc(o.p.producto)}</td><td>${o.por}</td><td class="num">${dinero(o.p.precio)}</td><td class="num">${o.d}%</td><td class="num">${dinero(Math.round(VJ.centavos(o.p.precio) * (100 - o.d) / 100) / 100)}</td></tr>`).join('')}
      </tbody></table></div>
      ${sin.length ? `<details class="mas"><summary>Sin coincidencia (${sin.length})</summary><div class="desplazable"><table class="tabla-mini"><tbody>${sin.map(s => `<tr><td>Fila ${s.fila}</td><td>${esc(s.texto)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      <div class="botones"><button class="btn btn-primario" id="aplicarDescuentos" ${ok.length ? '' : 'disabled'}>Aplicar descuentos</button><button class="btn" id="cancelarDescuentos">Cancelar</button></div>`;
  }
  function aplicarDescuentos() {
    const plan = planDesc; if (!plan) return;
    const destino = $('#destinoDescuentos').value;
    if (destino === 'producto') {
      if ($('#limpiarDescuentos').checked) { const set = new Set(plan.ok.map(o => o.p.id)); inv.forEach(p => { if (!set.has(p.id) && p.descuento) { p.descuento = 0; editados.add(p.id); } }); }
      plan.ok.forEach(o => { o.p.descuento = o.d; editados.add(o.p.id); });
      aviso(`Descuentos aplicados a ${plan.ok.length} productos.`);
    } else {
      // Una promoción por cada % distinto, para que cada producto conserve su descuento exacto
      const mes = mesActual();
      const grupos = new Map(); plan.ok.forEach(o => grupos.set(o.d, [...(grupos.get(o.d) || []), o.p.id]));
      for (const [d, ids] of grupos) {
        const titulo = `Ofertas de ${mes.nombre}${grupos.size > 1 ? ` ${d}%` : ''}`;
        promos.unshift(VJ.normalizarPromociones([{ id: idPromoUnico(titulo), titulo, etiqueta: `-${d}%`, descuento: d, desde: mes.desde, hasta: mes.hasta, productos: ids, activo: true, color: 'rojo' }])[0]);
      }
      aviso(`Se crearon ${grupos.size} promoción(es). Edítalas para ajustar título e imagen.`, 5000);
    }
    planDesc = null; $('#vistaDescuentos').innerHTML = ''; $('#excelDescuentos').value = '';
    reindexar(); renderTodo(); marcarCambios();
  }

  /* ---------- Fotos en lote ---------- */
  let planFotos = [];
  function analizarFotos(files) {
    const ind = indicesInventario();
    planFotos = [...files].filter(f => /^image\//.test(f.type)).map(f => {
      const base = f.name.replace(/\.[^.]+$/, '').trim();
      let p = null, por = '';
      if (/^\d+$/.test(base) && porId.has(Number(base))) { p = porId.get(Number(base)); por = 'ID'; }
      if (!p) { const c = ind.porCodigo.get(VJ.claveCodigo(base)); if (c) { p = c; por = 'código'; } }
      if (!p) { const c = ind.porNombre.get(VJ.normTexto(base.replace(/[_]+/g, ' '))); if (c && c.length === 1) { p = c[0]; por = 'nombre'; } }
      return { file: f, base, id: p ? p.id : null, por, url: URL.createObjectURL(f) };
    });
    renderPlanFotos();
  }
  function renderPlanFotos() {
    const ok = planFotos.filter(x => x.id).length;
    const opciones = '<option value="">— elegir producto —</option>' + [...inv].sort((a, b) => a.producto.localeCompare(b.producto, 'es')).map(p => `<option value="${p.id}">${esc(p.producto)} · ${esc(p.marca)} (ID ${p.id})</option>`).join('');
    $('#vistaFotos').innerHTML = `
      <div class="resumen-import"><div><b>${planFotos.length}</b><span>fotos</span></div><div><b>${ok}</b><span>con producto</span></div><div class="${planFotos.length - ok ? 'rojo' : ''}"><b>${planFotos.length - ok}</b><span>sin asignar</span></div></div>
      <div class="desplazable"><table class="tabla-mini"><thead><tr><th>Foto</th><th>Archivo</th><th>Producto</th></tr></thead><tbody>
      ${planFotos.map((x, i) => `<tr><td><img src="${esc(x.url)}" alt="" style="width:48px;height:48px;object-fit:contain"></td><td>${esc(x.file.name)}${x.por ? `<br><small>por ${x.por}</small>` : ''}</td><td><select data-foto-lote="${i}" style="max-width:340px;height:36px">${opciones.replace(`value="${x.id}"`, `value="${x.id}" selected`)}</select></td></tr>`).join('')}
      </tbody></table></div>
      <div class="botones"><button class="btn btn-primario" id="aplicarFotos" ${ok ? '' : 'disabled'}>Asignar ${ok} foto${ok === 1 ? '' : 's'}</button><button class="btn" id="cancelarFotos">Cancelar</button></div>`;
  }
  async function aplicarFotos() {
    const lista = planFotos.filter(x => x.id && porId.has(x.id));
    const comoGaleria = $('#fotosComoGaleria').checked;
    const btn = $('#aplicarFotos'); btn.disabled = true;
    let hechos = 0, repetidas = 0;
    for (const x of lista) {
      btn.textContent = `Optimizando ${++hechos} de ${lista.length}…`;
      try {
        const ruta = await prepararFotoProducto(x.id, x.file);
        if (productoConMismaFoto(ruta, x.id)) repetidas++;
        const p = porId.get(x.id);
        if (comoGaleria && p.imagen && p.imagen !== ruta) { if (!p.galeria.includes(ruta)) p.galeria.push(ruta); }
        else p.imagen = ruta;
        if (!nuevos.has(x.id)) editados.add(x.id);
      } catch (e) { aviso('Error con ' + x.file.name + ': ' + e.message); }
    }
    planFotos.forEach(x => URL.revokeObjectURL(x.url)); planFotos = [];
    $('#vistaFotos').innerHTML = ''; $('#lotesFotos').value = '';
    renderTodo(); marcarCambios();
    aviso(`${lista.length} fotos asignadas. Se subirán al publicar.${repetidas ? ` Atención: ${repetidas} son idénticas a la foto de otro producto; revísalas con el filtro “Foto repetida”.` : ''}`, repetidas ? 8000 : 4000);
  }

  /* =======================================================================
     VALIDACIÓN Y PUBLICACIÓN
     ======================================================================= */
  function validar() {
    const errores = [], avisos = [];
    const ids = new Set();
    for (const p of inv) { if (ids.has(p.id)) errores.push(`ID repetido: ${p.id}`); ids.add(p.id); if (!p.producto) errores.push(`Producto sin nombre (ID ${p.id})`); }
    const cods = new Map();
    for (const p of inv) if (p.codigo) { const k = VJ.claveModuloCodigo(p.modulo, p.codigo); cods.set(k, [...(cods.get(k) || []), p]); }
    for (const [, ps] of cods) if (ps.length > 1) errores.push(`Código “${ps[0].codigo}” repetido en el módulo ${ps[0].modulo || '(sin módulo)'}: ${ps.map(p => `${p.producto} (ID ${p.id})`).join(', ')}`);
    const firmas = new Map();
    for (const p of inv) { const k = VJ.firmaProducto(p); firmas.set(k, [...(firmas.get(k) || []), p]); }
    for (const [, ps] of firmas) if (ps.length > 1) avisos.push(`Mismo nombre y marca: ${ps[0].producto} (IDs ${ps.map(p => p.id).join(', ')})`);
    const cero = inv.filter(p => !(p.precio > 0));
    if (cero.length) avisos.push(`${cero.length} producto(s) con precio 0: ${cero.slice(0, 5).map(p => p.producto).join(', ')}${cero.length > 5 ? '…' : ''}`);
    const altos = inv.filter(p => p.descuento >= 70);
    if (altos.length) avisos.push(`${altos.length} producto(s) con descuento de 70 % o más: ${altos.slice(0, 5).map(p => p.producto).join(', ')}`);
    for (const pr of promos) {
      if (pr.desde && pr.hasta && pr.desde > pr.hasta) errores.push(`La promoción “${pr.titulo || pr.id}” termina antes de empezar.`);
      const faltan = pr.productos.filter(id => !porId.has(id)).length;
      if (faltan) avisos.push(`La promoción “${pr.titulo || pr.id}” tenía ${faltan} producto(s) que ya no existen; se quitarán.`);
      if (VJ.estadoPromo(pr) === 'activa' && !pr.titulo && !pr.imagen) avisos.push(`La promoción activa “${pr.id}” no tiene título ni imagen.`);
      if (pr.activo && VJ.estadoPromo(pr) === 'vencida') avisos.push(`“${pr.titulo || pr.id}” ya venció; no se mostrará.`);
    }
    const rangos = (a, b) => (a.desde || '0000') <= (b.hasta || '9999') && (b.desde || '0000') <= (a.hasta || '9999');
    especiales.forEach((e, i) => {
      const p = porId.get(e.producto);
      if (!p) { avisos.push(`Un descuento especial apunta a un producto que ya no existe (${e.id}); se quitará.`); return; }
      if (!e.descripcion) errores.push(`El descuento especial de “${p.producto}” no tiene descripción.`);
      if (e.desde && e.hasta && e.desde > e.hasta) errores.push(`El descuento especial de “${p.producto}” termina antes de empezar.`);
      if (e.activo && especiales.some((x, k) => k > i && x.activo && x.producto === e.producto && rangos(x, e))) errores.push(`“${p.producto}” tiene dos descuentos especiales activos en fechas que se cruzan.`);
    });
    vendedores.forEach(v => { if (!v.hash || !v.sal) errores.push(`El vendedor “${v.nombre}” no tiene clave.`); });
    const nombresV = vendedores.map(v => VJ.normTexto(v.nombre));
    if (new Set(nombresV).size !== nombresV.length) avisos.push('Hay vendedores con el mismo nombre; en los pedidos no se podrán distinguir.');
    if (tasa && VJ.diasDesde(tasa.fecha) > TIENDA.tasaVieja) avisos.push(`La tasa BCV publicada es del ${tasa.fecha || 'día desconocido'}. Actualízala para que los precios en bolívares sean correctos.`);
    if (!inv.length) errores.push('El catálogo quedaría vacío.');
    else if (inv.every(p => p.oculto)) avisos.unshift('Todos los productos quedarán ocultos del catálogo público.');
    return { errores, avisos };
  }

  function abrirPublicar() {
    const e = estadoCambios();
    const cuerpo = $('#cuerpoPublicar'), pie = $('#piePublicar');
    if (!hayConexion()) {
      cuerpo.innerHTML = '<p>Para publicar necesitas configurar la conexión con GitHub (usuario, repositorio y token).</p>';
      pie.innerHTML = '<button class="btn" data-cerrar>Cerrar</button><button class="btn btn-azul" id="irConexion">Configurar conexión</button>';
      abrirHoja('#hojaPublicar'); return;
    }
    if (!e.sucio) { aviso('No hay cambios por publicar.'); return; }
    const { errores, avisos } = ROL === 'visuales' ? { errores: [], avisos: [] } : validar();
    const resumen = [];
    if (e.prod) resumen.push(ROL === 'visuales' ? `fotos de ${editados.size} producto(s)` : `productos (${editados.size} editados, ${nuevos.size} nuevos)`);
    if (e.promo) resumen.push(ROL === 'visuales' ? 'banners' : 'promociones');
    if (e.esp) resumen.push('descuentos especiales');
    if (e.ven) resumen.push('vendedores');
    if (e.tasa) resumen.push(`tasa BCV (${VJ.dineroBs(tasa.tasa)})`);
    if (e.fotos) resumen.push(`${e.fotos} foto(s) nuevas`);
    cuerpo.innerHTML = `<div class="cuerpo-publicar">
      <p><strong>${esc(cfg().owner)}/${esc(cfg().repo)}</strong> (rama ${esc(cfg().branch)}) · ${esc(resumen.join(', '))}</p>
      ${errores.length ? `<div class="val-error"><h3>Hay que corregir antes de publicar</h3><ul class="lista-val">${errores.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${avisos.length ? `<div class="val-aviso"><h3>Revisa (no impide publicar)</h3><ul class="lista-val">${avisos.slice(0, 30).map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
      ${!errores.length && !avisos.length ? '<div class="val-ok"><h3>Todo en orden ✓</h3></div>' : ''}
      <label class="campo"><span>Descripción del cambio (opcional)</span><input id="mensajeCommit" placeholder="Ej.: Precios de la semana y promo de noviembre"></label>
      <ol class="pasos" id="pasosPublicar" hidden></ol>
    </div>`;
    pie.innerHTML = `<button class="btn" data-cerrar>Cancelar</button><button class="btn btn-primario" id="confirmarPublicar" ${errores.length ? 'disabled' : ''}>Publicar ahora</button>`;
    abrirHoja('#hojaPublicar');
  }

  function aBase64(bytes) {
    let s = ''; const paso = 0x8000;
    for (let i = 0; i < bytes.length; i += paso) s += String.fromCharCode.apply(null, bytes.subarray(i, i + paso));
    return btoa(s);
  }
  async function leerBlobTexto(sha) {
    const b = await gh(`/git/blobs/${sha}`);
    const bin = atob(String(b.content).replace(/\n/g, ''));
    return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
  }
  // Mezcla de 3 vías por ID: parte de la versión REMOTA (la más reciente) y
  // solo sobrescribe los campos permitidos que este rol cambió respecto a su base.
  function fusionar(base, localL, remoto, campos, puedeCrear, nuevoId) {
    const igual = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const B = new Map(base.map(x => [x.id, x])), L = new Map(localL.map(x => [x.id, x])), R = new Map(remoto.map(x => [x.id, x]));
    const salida = [], reasignados = new Map();
    let conflictos = 0, perdidos = 0;
    for (const r of remoto) {
      const b = B.get(r.id), l = L.get(r.id);
      if (b && !l && puedeCrear) continue; // eliminado en este panel
      const res = { ...r };
      if (b && l) for (const c of campos) if (!igual(l[c], b[c])) { if (!igual(r[c], b[c]) && !igual(r[c], l[c])) conflictos++; res[c] = l[c]; }
      salida.push(res);
    }
    for (const b of base) if (!R.has(b.id) && L.has(b.id) && campos.some(c => !igual(L.get(b.id)[c], b[c]))) perdidos++;
    if (puedeCrear) {
      for (const l of localL.filter(x => !B.has(x.id)).reverse()) {
        const item = { ...l };
        if (salida.some(x => x.id === item.id)) { const n = nuevoId(salida, item); reasignados.set(item.id, n); item.id = n; }
        salida.unshift(item);
      }
    }
    return { lista: salida, conflictos, perdidos, reasignados };
  }
  function aBase64(bytes) {
    let s = ''; const paso = 0x8000;
    for (let i = 0; i < bytes.length; i += paso) s += String.fromCharCode.apply(null, bytes.subarray(i, i + paso));
    return btoa(s);
  }
  async function publicar() {
    const btn = $('#confirmarPublicar'); btn.disabled = true; btn.textContent = 'Publicando…';
    const pasosEl = $('#pasosPublicar'); pasosEl.hidden = false;
    const pasos = ['Leyendo la versión más reciente en GitHub', 'Subiendo fotos', 'Guardando productos y promociones', 'Creando la publicación', 'Actualizando la rama'];
    pasosEl.innerHTML = pasos.map(p => `<li>${p}</li>`).join('');
    const marca = (i, estado, extra) => { const li = pasosEl.children[i]; li.className = estado; li.textContent = pasos[i] + (extra ? ' — ' + extra : ''); };
    let paso = 0;
    try {
      const c = cfg(), per = PERMISOS[ROL];
      const rutaProd = rutaRepo(TIENDA.archivoProductos), rutaPromo = rutaRepo(TIENDA.archivoPromociones);

      // 1. Versión remota actual + mezcla de los campos de este rol
      marca(0, 'actual');
      const ref = await gh(`/git/ref/heads/${encodeURIComponent(c.branch)}`);
      const commitBase = ref.object.sha;
      const commit = await gh(`/git/commits/${commitBase}`);
      const arbol = await gh(`/git/trees/${commit.tree.sha}?recursive=1`);
      const enRepo = new Map(arbol.tree.filter(t => t.type === 'blob').map(t => [t.path, t.sha]));
      const shaRemProd = enRepo.get(rutaProd) || null, shaRemPromo = enRepo.get(rutaPromo) || null;
      const txtRemProd = !shaRemProd ? '[]' : shaRemProd === shaBase.prod ? snap.prod : await leerBlobTexto(shaRemProd);
      const txtRemPromo = !shaRemPromo ? '[]' : shaRemPromo === shaBase.promo ? snap.promo : await leerBlobTexto(shaRemPromo);
      const remProd = VJ.normalizarInventario(JSON.parse(txtRemProd)).productos;
      const remPromo = VJ.normalizarPromociones(JSON.parse(txtRemPromo));
      const fp = fusionar(JSON.parse(snap.prod), inv, remProd, per.prod, per.crear, l => l.reduce((m, x) => Math.max(m, x.id), 0) + 1);
      const promosLocal = promos.map(p => ({ ...p, productos: p.productos.map(id => fp.reasignados.get(id) || id) }));
      const fpr = fusionar(JSON.parse(snap.promo), promosLocal, remPromo, per.promo, per.crear, (l, it) => { let n = 2, id; do { id = it.id + '-' + (n++); } while (l.some(x => x.id === id)); return id; });
      const prodFinal = VJ.normalizarInventario(fp.lista).productos;
      const promosFinal = VJ.normalizarPromociones(fpr.lista);
      const textoProd = serializarProductos(prodFinal), textoPromo = serializarPromos(promosFinal, prodFinal);
      // Descuentos especiales y vendedores: misma mezcla de 3 vías
      const rutaEsp = rutaRepo(TIENDA.archivoEspeciales), rutaVen = rutaRepo(TIENDA.archivoVendedores);
      const shaRemEsp = enRepo.get(rutaEsp) || null, shaRemVen = enRepo.get(rutaVen) || null;
      const txtRemEsp = !shaRemEsp ? '[]' : shaRemEsp === shaBase.esp ? snap.esp : await leerBlobTexto(shaRemEsp);
      const txtRemVen = !shaRemVen ? '[]' : shaRemVen === shaBase.ven ? snap.ven : await leerBlobTexto(shaRemVen);
      const idTexto = (l, it) => { let n = 2, id; do { id = it.id + '-' + (n++); } while (l.some(x => x.id === id)); return id; };
      const espLocal = especiales.map(x => ({ ...x, producto: fp.reasignados.get(x.producto) || x.producto }));
      const fe = fusionar(JSON.parse(snap.esp), espLocal, VJ.normalizarEspeciales(JSON.parse(txtRemEsp)), per.esp, per.crear, idTexto);
      const fv = fusionar(JSON.parse(snap.ven), vendedores, VJ.normalizarVendedores(JSON.parse(txtRemVen)), per.ven, per.crear, idTexto);
      const espFinal = VJ.normalizarEspeciales(fe.lista), venFinal = VJ.normalizarVendedores(fv.lista);
      const textoEsp = serializarEspeciales(espFinal, prodFinal), textoVen = serializarVendedores(venFinal);
      const shaNuevoEsp = await VJ.shaGitBlob(textoEsp), shaNuevoVen = await VJ.shaGitBlob(textoVen);
      // Tasa BCV: un solo registro; gana la de este panel si la cambió, si no la de GitHub
      const rutaTasa = rutaRepo(TIENDA.archivoTasa);
      const shaRemTasa = enRepo.get(rutaTasa) || null;
      const txtRemTasa = !shaRemTasa ? '' : shaRemTasa === shaBase.tasa ? snap.tasa : await leerBlobTexto(shaRemTasa);
      const tasaRem = txtRemTasa ? VJ.normalizarTasa(JSON.parse(txtRemTasa)) : null;
      const tasaFinal = per.tasa && serializarTasa(tasa) !== snap.tasa ? tasa : tasaRem;
      const textoTasa = serializarTasa(tasaFinal);
      const shaNuevoTasa = textoTasa ? await VJ.shaGitBlob(textoTasa) : null;
      const shaNuevoProd = await VJ.shaGitBlob(textoProd), shaNuevoPromo = await VJ.shaGitBlob(textoPromo);
      const integrados = (shaRemProd && shaRemProd !== shaBase.prod) || (shaRemPromo && shaRemPromo !== shaBase.promo) || (shaRemEsp && shaRemEsp !== shaBase.esp) || (shaRemVen && shaRemVen !== shaBase.ven) || (shaRemTasa && shaRemTasa !== shaBase.tasa);
      const conflictos = fp.conflictos + fpr.conflictos + fe.conflictos + fv.conflictos, perdidos = fp.perdidos + fpr.perdidos + fe.perdidos + fv.perdidos;
      marca(0, 'hecho', integrados ? 'se integraron cambios publicados por la otra fase' : 'sin cambios ajenos');

      // 2. Fotos pendientes que siguen en uso tras la mezcla
      paso = 1; marca(1, 'actual');
      const enUso = refsImagenes(prodFinal, promosFinal);
      const fotos = [...pendientes.entries()].filter(([r]) => enUso.has(r));
      const entradas = []; const cola = [...fotos]; let n = 0;
      async function trabajador() {
        while (cola.length) {
          const [ruta, { blob }] = cola.shift();
          const b = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: aBase64(new Uint8Array(await blob.arrayBuffer())), encoding: 'base64' }) });
          entradas.push({ path: rutaRepo(ruta), mode: '100644', type: 'blob', sha: b.sha });
          marca(1, 'actual', `${++n} de ${fotos.length}`);
        }
      }
      await Promise.all([trabajador(), trabajador(), trabajador()]);
      marca(1, 'hecho', fotos.length ? `${fotos.length} subida(s)` : 'ninguna');

      // 3. JSON + limpieza de fotos que ya nadie usa
      paso = 2; marca(2, 'actual');
      if (shaRemProd !== shaNuevoProd) { const b = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: textoProd, encoding: 'utf-8' }) }); entradas.push({ path: rutaProd, mode: '100644', type: 'blob', sha: b.sha }); }
      if (shaRemPromo !== shaNuevoPromo) { const b = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: textoPromo, encoding: 'utf-8' }) }); entradas.push({ path: rutaPromo, mode: '100644', type: 'blob', sha: b.sha }); }
      if (shaRemEsp !== shaNuevoEsp && (shaRemEsp || espFinal.length)) { const b = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: textoEsp, encoding: 'utf-8' }) }); entradas.push({ path: rutaEsp, mode: '100644', type: 'blob', sha: b.sha }); }
      if (textoTasa && shaRemTasa !== shaNuevoTasa) { const b = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: textoTasa, encoding: 'utf-8' }) }); entradas.push({ path: rutaTasa, mode: '100644', type: 'blob', sha: b.sha }); }
      if (shaRemVen !== shaNuevoVen && (shaRemVen || venFinal.length)) { const b = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: textoVen, encoding: 'utf-8' }) }); entradas.push({ path: rutaVen, mode: '100644', type: 'blob', sha: b.sha }); }
      const carpetas = [rutaRepo(TIENDA.carpetaImgProductos) + '/', rutaRepo(TIENDA.carpetaImgPromos) + '/'];
      let borradas = 0;
      for (const r of new Set([...refsImagenes(remProd, remPromo), ...refsBase])) {
        const completa = rutaRepo(r);
        if (!enUso.has(r) && enRepo.has(completa) && carpetas.some(cp => completa.startsWith(cp))) { entradas.push({ path: completa, mode: '100644', type: 'blob', sha: null }); borradas++; }
      }
      const sinDiferencias = entradas.length === 0;
      if (sinDiferencias) {
        // Una eliminación ya aplicada es válida. Una edición que perdió su registro
        // remoto necesita revisión antes de sustituir la base y limpiar el borrador.
        while (pasosEl.children.length > paso + 1) pasosEl.lastElementChild.remove();
        pasos[paso] = 'Comparación con GitHub';
        $('#mensajeCommit').closest('label').hidden = true;
        if (perdidos) {
          marca(2, 'fallo', 'Hay cambios locales en elementos eliminados de GitHub.');
          pasosEl.insertAdjacentHTML('afterend', '<p class="alerta-txt">Conservamos tu borrador. Revisa los elementos eliminados antes de continuar. Puedes descargar un respaldo desde Conexión y respaldo.</p>');
          $('#piePublicar').innerHTML = '<button class="btn btn-primario" data-cerrar>Revisar cambios</button>';
          return;
        }
        marca(2, 'hecho', 'El contenido coincide con GitHub.');
      } else {
        marca(2, 'hecho', borradas ? `${borradas} foto(s) antiguas eliminadas` : '');
        // 4. Árbol + commit
        paso = 3; marca(3, 'actual');
        const nuevoArbol = await gh('/git/trees', { method: 'POST', body: JSON.stringify({ base_tree: commit.tree.sha, tree: entradas }) });
        const msg = `[${ROLES[ROL].nombre}] ` + ($('#mensajeCommit').value.trim() || (ROL === 'visuales' ? 'Actualizar fotos' : 'Actualizar inventario')) + ` · ${new Date().toLocaleString('es-VE')}`;
        const nuevoCommit = await gh('/git/commits', { method: 'POST', body: JSON.stringify({ message: msg, tree: nuevoArbol.sha, parents: [commitBase] }) });
        marca(3, 'hecho');

        // 5. Mover la rama sin forzar (si alguien publicó en este instante, falla y se reintenta)
        paso = 4; marca(4, 'actual');
        await gh(`/git/refs/heads/${encodeURIComponent(c.branch)}`, { method: 'PATCH', body: JSON.stringify({ sha: nuevoCommit.sha, force: false }) });
        if (VJ.urlConector() && shaRemProd !== shaNuevoProd) {
          await VJ.conector('refrescarStock', { clave: claveSesion, commit: nuevoCommit.sha }, 15000).catch(() => {});
        }
        marca(4, 'hecho');
      }

      // Éxito: el resultado mezclado pasa a ser la nueva base del panel
      for (const [ruta, { url }] of fotos) vistasLocales.set(ruta, url);
      for (const [ruta, { url }] of pendientes) if (!enUso.has(ruta)) URL.revokeObjectURL(url);
      pendientes.clear();
      inv = prodFinal; promos = promosFinal; especiales = espFinal; vendedores = venFinal; tasa = tasaFinal; reindexar();
      snap.prod = textoProd; snap.promo = textoPromo; snap.esp = textoEsp; snap.ven = textoVen; snap.tasa = textoTasa;
      shaBase.prod = shaNuevoProd; shaBase.promo = shaNuevoPromo; shaBase.esp = shaNuevoEsp; shaBase.ven = shaNuevoVen; shaBase.tasa = shaNuevoTasa;
      refsBase = enUso; nuevos.clear(); editados.clear(); seleccion.clear(); origen = 'github';
      local.removeItem(claveBorrador());
      renderTodo(); marcarCambios();
      $('#piePublicar').innerHTML = `<a class="btn btn-azul" href="./" target="_blank" rel="noopener" style="display:inline-grid;place-items:center;text-decoration:none">Ver catálogo</a><button class="btn btn-primario" data-cerrar>Listo</button>`;
      const notas = [];
      if (integrados) notas.push('Se incorporaron los cambios que la otra fase había publicado; el panel ya muestra la versión combinada.');
      if (conflictos) notas.push(`${conflictos} campo(s) habían cambiado también en GitHub; quedó tu versión.`);
      if (perdidos) notas.push(`${perdidos} elemento(s) que editaste fueron eliminados en GitHub por la otra fase y no se restauraron.`);
      const resultado = sinDiferencias
        ? '<strong>✓ Ya estaba al día.</strong> El panel se sincronizó con GitHub sin crear otra publicación.'
        : '<strong>✓ Publicado.</strong> GitHub Pages tarda 1–2 minutos en mostrar los cambios.';
      pasosEl.insertAdjacentHTML('afterend', `<p class="val-ok">${resultado}</p>${notas.map(t => `<p class="nota">${esc(t)}</p>`).join('')}`);
    } catch (err) {
      marca(paso, 'fallo', err.message);
      btn.disabled = false; btn.textContent = 'Reintentar';
      if (err.status === 422 && paso === 4) $('#pasosPublicar').insertAdjacentHTML('afterend', '<p class="alerta-txt">Alguien publicó en este mismo instante. Pulsa “Reintentar”: se volverá a leer GitHub y a mezclar.</p>');
    }
  }

  /* ---------- Conexión ---------- */
  function cargarFormCfg() {
    const c = cfg();
    $('#cfgOwner').value = c.owner; $('#cfgRepo').value = c.repo; $('#cfgBranch').value = c.branch; $('#cfgCarpeta').value = c.carpeta;
    $('#cfgToken').value = c.token; $('#cfgRecordar').checked = !!local.getItem('vj_token');
  }
  async function guardarCfg() {
    const datos = { owner: $('#cfgOwner').value.trim(), repo: $('#cfgRepo').value.trim(), branch: $('#cfgBranch').value.trim() || 'main', carpeta: $('#cfgCarpeta').value.trim().replace(/^\/+|\/+$/g, '') };
    local.setItem('vj_cfg', JSON.stringify(datos));
    const tok = $('#cfgToken').value.trim();
    sesion.removeItem('vj_token'); local.removeItem('vj_token');
    if (tok) ($('#cfgRecordar').checked ? local : sesion).setItem('vj_token', tok);
    const out = $('#resultadoCfg');
    out.textContent = 'Probando conexión…';
    try {
      const repo = await gh('');
      if (repo.permissions && !repo.permissions.push) throw new Error('El token puede leer pero no escribir en este repositorio.');
      await gh(`/git/ref/heads/${encodeURIComponent(datos.branch)}`);
      out.innerHTML = `<span class="baja">✓ Conectado a ${esc(repo.full_name)} (rama ${esc(datos.branch)}).</span>`;
    } catch (e) { out.innerHTML = `<span class="alerta-txt">✕ ${esc(e.message)}</span>`; }
  }
  async function recargarDesdeGH() {
    if (!hayConexion()) { aviso('Primero configura la conexión.'); return; }
    if (estadoCambios().sucio && !confirm('Perderás los cambios sin publicar. ¿Recargar desde GitHub?')) return;
    try { pendientes.clear(); await cargar(true); renderTodo(); marcarCambios(); aviso('Datos recargados desde GitHub.'); }
    catch (e) { aviso('No se pudo recargar: ' + e.message, 5000); }
  }
  function descargarRespaldo() {
    const blob = new Blob([JSON.stringify({ fecha: new Date().toISOString(), productos: JSON.parse(serializarProductos(inv)), promociones: JSON.parse(serializarPromos(promos)), especiales: JSON.parse(serializarEspeciales(especiales)), vendedores: JSON.parse(serializarVendedores(vendedores)), tasa }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `respaldo-digimarket-${VJ.hoyISO()}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function restaurarRespaldo(file) {
    if (ROL !== 'inventario') return;
    try {
      const d = JSON.parse(await file.text());
      const lista = Array.isArray(d) ? d : d.productos;
      if (!Array.isArray(lista) || !lista.length) throw new Error('El archivo no contiene productos.');
      if (!confirm(`Restaurar ${lista.length} productos${d.promociones ? ' y ' + d.promociones.length + ' promociones' : ''}? Quedará como cambio sin publicar.`)) return;
      inv = VJ.normalizarInventario(lista).productos;
      if (Array.isArray(d.promociones)) promos = VJ.normalizarPromociones(d.promociones);
      if (Array.isArray(d.especiales)) especiales = VJ.normalizarEspeciales(d.especiales);
      if (Array.isArray(d.vendedores)) vendedores = VJ.normalizarVendedores(d.vendedores);
      reindexar(); renderTodo(); marcarCambios(); aviso('Respaldo restaurado. Revisa y publica.');
    } catch (e) { aviso('No se pudo leer el respaldo: ' + e.message, 5000); }
  }

  /* ---------- Pestañas ---------- */
  function activarTab(t) {
    if (!ROLES[ROL]?.tabs.includes(t)) return;
    if (t === 'pedidos') {
      const marco = $('#panelPedidos');
      // Solo se utiliza la plantilla estática de Admin, sin interpolar datos ni credenciales.
      if (!marco.hasAttribute('srcdoc')) {
        const plantilla = $('#contenidoPedidos').innerHTML;
        marco.setAttribute('srcdoc', '<!doctype html><html lang="es"><head><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width,initial-scale=1"><title>Pedidos vendedores</title></head>' +
          '<body class="pv-body">' + plantilla + '</body></html>');
      }
      $('.pestana[data-tab="pedidos"]').scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    $$('.pestana').forEach(b => b.setAttribute('aria-selected', b.dataset.tab === t));
    $$('.tab').forEach(s => { s.hidden = s.id !== 'tab-' + t; });
    const panel = $('#tab-' + t); if (panel) { panel.classList.remove('entra-tab'); void panel.offsetWidth; panel.classList.add('entra-tab'); }
    window.scrollTo({ top: 0 });
    if (t === 'descripciones') renderDescripciones();
    if (t === 'productos' && inv.length) renderTabla();
    if (t === 'importar' && $('#excelProductos').files[0]) analizarImport($('#excelProductos').files[0]);
    if (t === 'historial' && !hist.cargado && !hist.cargando) cargarHistorial();
    if (t === 'conexion') pintarEstadoConector();
  }

  /* =======================================================================
     EVENTOS
     ======================================================================= */
  function eventos() {
    $$('.pestana').forEach(b => b.addEventListener('click', () => activarTab(b.dataset.tab)));
    $('#pvIrPedidos').addEventListener('click', () => activarTab('pedidos'));
    $('#btnPublicar').addEventListener('click', abrirPublicar);
    $('#btnSalir').addEventListener('click', () => {
      if (estadoCambios().sucio && !confirm('Tienes cambios sin publicar (quedan guardados como borrador en este equipo). ¿Salir?')) return;
      $('#panelPedidos').removeAttribute('srcdoc');
      saliendo = true; sesion.removeItem('vj_admin_rol'); sesion.removeItem('vj_admin_k'); sesion.removeItem('vj_paso_admin'); location.href = './';
    });
    const filtrarDescripciones = () => { paginaDescripciones = 1; renderDescripciones(); };
    $('#buscarDescripcion').addEventListener('input', VJ.debounce(filtrarDescripciones, 120));
    $('#filtroDescripcion').addEventListener('change', filtrarDescripciones);
    $('#descAnterior').addEventListener('click', () => { paginaDescripciones--; renderDescripciones(); });
    $('#descSiguiente').addEventListener('click', () => { paginaDescripciones++; renderDescripciones(); });
    $('#listaDescripciones').addEventListener('input', e => {
      if (e.target.matches('[data-comercial], [data-descripcion]')) editarTextos(e.target.closest('[data-id]'), false);
    });
    $('#listaDescripciones').addEventListener('click', e => {
      if (e.target.closest('[data-restaurar-textos]')) editarTextos(e.target.closest('[data-id]'), true);
    });
    // Fase Visuales: fotos por producto
    $('#ffBuscar').addEventListener('input', VJ.debounce(() => { vistaF.q = $('#ffBuscar').value; vistaF.pag = 1; renderFotos(); }, 180));
    $('#ffCategoria').addEventListener('change', e => { vistaF.cat = e.target.value; vistaF.pag = 1; renderFotos(); });
    $('#ffFiltro').addEventListener('change', e => { vistaF.filtro = e.target.value; vistaF.pag = 1; renderFotos(); });
    $('#kpisFotos').addEventListener('click', e => { const b = e.target.closest('[data-ffiltro]'); if (!b) return; vistaF.filtro = b.dataset.ffiltro; $('#ffFiltro').value = vistaF.filtro; vistaF.pag = 1; renderFotos(); });
    $('#pagFotos').addEventListener('click', e => { const b = e.target.closest('[data-pagf]'); if (b && !b.disabled) { vistaF.pag = Number(b.dataset.pagf); renderFotos(); $('#gridFotos').scrollIntoView({ block: 'start' }); } });
    const gf = $('#gridFotos');
    gf.addEventListener('click', e => {
      const card = e.target.closest('.foto-card[data-id]'); if (!card) return;
      const id = Number(card.dataset.id);
      if (e.target.closest('[data-subir]')) { fotoRapidaId = id; $('#fotoRapida').click(); }
      else if (e.target.closest('[data-galeria]')) abrirEditor(id);
    });
    gf.addEventListener('dragover', e => { const z = e.target.closest('.foto-zona'); if (z) { e.preventDefault(); z.classList.add('soltar'); } });
    gf.addEventListener('dragleave', e => { const z = e.target.closest('.foto-zona'); if (z) z.classList.remove('soltar'); });
    gf.addEventListener('drop', e => { const z = e.target.closest('.foto-zona'); if (!z) return; e.preventDefault(); z.classList.remove('soltar'); const f = e.dataTransfer.files[0]; if (f) asignarFotoRapida(Number(z.closest('[data-id]').dataset.id), f); });
    // Fase Visuales: banners
    const lb = $('#listaBanners');
    lb.addEventListener('change', async e => {
      const inp = e.target.closest('[data-banner]'); if (!inp || !inp.files[0]) return;
      const pr = promos.find(p => p.id === inp.closest('[data-banner-promo]').dataset.bannerPromo); if (!pr) return;
      const movil = inp.dataset.banner === 'movil';
      try { pr[movil ? 'imagenMovil' : 'imagen'] = await prepararFotoPromo(pr.id, inp.files[0], movil); renderBanners(); marcarCambios(); aviso('Banner listo. Se subirá al publicar.'); }
      catch (err) { aviso('No se pudo procesar la imagen: ' + err.message); }
    });
    lb.addEventListener('click', e => {
      const q = e.target.closest('[data-quitar-banner]'); if (!q) return;
      const pr = promos.find(p => p.id === q.closest('[data-banner-promo]').dataset.bannerPromo); if (!pr) return;
      pr[q.dataset.quitarBanner === 'movil' ? 'imagenMovil' : 'imagen'] = ''; renderBanners(); marcarCambios();
    });
    // Historial y estadísticas
    $('#btnHistCargar').addEventListener('click', cargarHistorial);
    $('#btnHistExcel').addEventListener('click', exportarHistorial);
    $('#hVendedor').addEventListener('change', () => hist.cargado && renderHistorial());
    $('#hBuscar').addEventListener('input', VJ.debounce(() => hist.cargado && renderHistorial(), 200));
    ['#hDesde', '#hHasta'].forEach(sel => $(sel).addEventListener('change', cargarHistorial));
    $('#btnProbarConector').addEventListener('click', probarConector);

    // Tasa BCV
    $('#btnTasa').addEventListener('click', abrirTasa);
    $('#formTasa').addEventListener('click', e => {
      if (e.target.id === 'reintentarTasa') buscarTasa();
      if (e.target.id === 'usarConsulta' && tasaPropuesta) aplicarTasa(tasaPropuesta.tasa, tasaPropuesta.fecha, tasaPropuesta.fuente);
      if (e.target.id === 'usarManual') aplicarTasa(VJ.parseNumero($('#tasaManual').value), $('#fechaManual').value, 'Manual (verificada en bcv.org.ve)');
    });
    $('#formTasa').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'tasaManual') { e.preventDefault(); $('#usarManual').click(); } });

    // Descuentos especiales
    $('#btnEspNuevo').addEventListener('click', () => abrirEspecial(null));
    $('#listaEspeciales').addEventListener('click', e => {
      const b = e.target.closest('[data-ea]'); if (!b) return;
      const id = b.closest('[data-esp-id]').dataset.espId; const x = especiales.find(y => y.id === id); if (!x) return;
      if (b.dataset.ea === 'editar') abrirEspecial(id);
      if (b.dataset.ea === 'activar') {
        if (!x.activo && especiales.some(y => y.id !== id && y.activo && y.producto === x.producto && rangosCruzan(x, y))) { aviso('Ese producto ya tiene otro descuento especial activo en esas fechas.'); return; }
        x.activo = !x.activo; reindexar(); renderTodo(); marcarCambios();
      }
      if (b.dataset.ea === 'borrar' && confirm('¿Eliminar este descuento especial?')) { especiales = especiales.filter(y => y.id !== id); reindexar(); renderTodo(); marcarCambios(); }
    });
    const fe = $('#formEspecial');
    fe.addEventListener('input', e => {
      if (e.target.id === 'buscarEspProd') {
        const terms = VJ.terminosBusqueda(e.target.value), res = $('#resultadosEsp');
        if (!terms.length) { res.innerHTML = ''; return; }
        const lista = inv.filter(p => terms.every(w => VJ.normTexto(`${p.id} ${p.codigo} ${p.producto} ${p.marca}`).includes(w))).slice(0, 30);
        res.innerHTML = lista.map(p => `<div class="item-sel"><span>${esc(p.producto)} <small>· ${esc(p.marca)} · ID ${p.id} · ${dinero(p.precio)}</small></span><button class="btn btn-mini" data-esp-elegir="${p.id}">Elegir</button></div>`).join('') || '<div class="item-sel">Sin resultados</div>';
      } else actualizarEdEsp();
    });
    fe.addEventListener('click', e => {
      const el = e.target.closest('[data-esp-elegir]'), cb = e.target.closest('[data-esp-cambiar]');
      if (!el && !cb) return;
      e.preventDefault(); leerEdEsp();
      edEsp.producto = el ? Number(el.dataset.espElegir) : 0;
      if (isNaN(edEsp.descuento)) edEsp.descuento = 0;
      renderEdEsp();
      if (cb) { const b = $('#buscarEspProd'); b && b.focus(); }
    });
    $('#guardarEspecial').addEventListener('click', guardarEspecial);
    // Vendedores
    $('#btnVenNuevo').addEventListener('click', () => abrirVendedor(null));
    $('#listaVendedores').addEventListener('click', e => {
      const b = e.target.closest('[data-va]'); if (!b) return;
      const id = b.closest('[data-ven-id]').dataset.venId; const v = vendedores.find(y => y.id === id); if (!v) return;
      if (b.dataset.va === 'editar') abrirVendedor(id);
      if (b.dataset.va === 'activar') { v.activo = !v.activo; renderTodo(); marcarCambios(); }
      if (b.dataset.va === 'borrar' && confirm(`¿Eliminar al vendedor “${v.nombre}”? Los pedidos abiertos con sus descuentos los perderán.`)) { vendedores = vendedores.filter(y => y.id !== id); renderTodo(); marcarCambios(); }
    });
    $('#guardarVendedor').addEventListener('click', guardarVendedor);
    $('#formVendedor').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); guardarVendedor(); } });

    $('#btnDeshacer').addEventListener('click', async () => {
      if (!confirm('¿Descartar todos los cambios sin publicar?')) return;
      inv = VJ.normalizarInventario(JSON.parse(snap.prod)).productos; promos = VJ.normalizarPromociones(JSON.parse(snap.promo));
      especiales = VJ.normalizarEspeciales(JSON.parse(snap.esp)); vendedores = VJ.normalizarVendedores(JSON.parse(snap.ven));
      tasa = snap.tasa ? VJ.normalizarTasa(JSON.parse(snap.tasa)) : null;
      for (const { url } of pendientes.values()) URL.revokeObjectURL(url);
      pendientes.clear(); nuevos.clear(); editados.clear(); seleccion.clear(); reindexar(); renderTodo(); marcarCambios();
    });

    // Filtros de la tabla
    const alBuscar = VJ.debounce(() => { vista.q = $('#fBuscar').value; vista.pag = 1; renderTabla(); }, 100);
    $('#fBuscar').addEventListener('input', alBuscar);
    [['#fCategoria', 'cat'], ['#fMarca', 'marca'], ['#fModulo', 'modulo'], ['#fRapido', 'rapido'], ['#fOrden', 'orden']].forEach(([s, k]) =>
      $(s).addEventListener('change', e => { vista[k] = e.target.value; vista.pag = 1; if (k === 'rapido') renderKPIs(); renderTabla(); }));
    $('#kpis').addEventListener('click', e => { const b = e.target.closest('[data-rapido]'); if (!b) return; vista.rapido = b.dataset.rapido; $('#fRapido').value = vista.rapido; vista.pag = 1; renderKPIs(); renderTabla(); });
    $('#pagProductos').addEventListener('click', e => { const b = e.target.closest('[data-pagp]'); if (b && !b.disabled) { vista.pag = Number(b.dataset.pagp); renderTabla(); $('#tablaProductos').scrollIntoView({ block: 'start' }); } });
    $('#btnNuevo').addEventListener('click', () => abrirEditor(null));
    $('#selTodos').addEventListener('change', e => { $$('#filasProductos .fila[data-id]').forEach(f => { const id = Number(f.dataset.id); e.target.checked ? seleccion.add(id) : seleccion.delete(id); }); renderTabla(); });
    $('#barraLote').addEventListener('click', e => { const b = e.target.closest('[data-lote]'); if (b) accionLote(b.dataset.lote); });

    // Edición en línea (delegada; el ID sale de la fila)
    const filas = $('#filasProductos');
    filas.addEventListener('change', e => {
      const t = e.target; const fila = t.closest('.fila[data-id]'); if (!fila) return;
      const id = Number(fila.dataset.id);
      if (t.matches('[data-sel]')) { t.checked ? seleccion.add(id) : seleccion.delete(id); fila.classList.toggle('sel', t.checked); renderLote(); return; }
      if (t.dataset.campo) aplicarCampo(id, t.dataset.campo, t.type === 'checkbox' ? t.checked : t.value, t);
    });
    filas.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input[type="text"]')) { e.preventDefault(); e.target.blur(); } });
    filas.addEventListener('click', e => {
      const fila = e.target.closest('.fila[data-id]'); if (!fila) return;
      const id = Number(fila.dataset.id), p = porId.get(id); if (!p) return;
      if (e.target.closest('[data-editar]')) abrirEditor(id);
      else if (e.target.closest('[data-foto]')) { fotoRapidaId = id; $('#fotoRapida').click(); }
      else if (e.target.closest('[data-borrar]') && confirm(`¿Eliminar “${p.producto}”?`)) {
        inv = inv.filter(x => x.id !== id); promos.forEach(pr => { pr.productos = pr.productos.filter(x => x !== id); });
        seleccion.delete(id); reindexar(); renderTodo(); marcarCambios();
      }
    });
    // Arrastrar una foto sobre la miniatura de una fila
    filas.addEventListener('dragover', e => { const th = e.target.closest('.thumb'); if (th) { e.preventDefault(); th.classList.add('soltar'); } });
    filas.addEventListener('dragleave', e => { const th = e.target.closest('.thumb'); if (th) th.classList.remove('soltar'); });
    filas.addEventListener('drop', e => {
      const th = e.target.closest('.thumb'); if (!th) return; e.preventDefault();
      const f = e.dataTransfer.files[0]; if (f) asignarFotoRapida(Number(th.closest('.fila').dataset.id), f);
    });
    $('#fotoRapida').addEventListener('change', e => { const f = e.target.files[0]; if (f && fotoRapidaId) asignarFotoRapida(fotoRapidaId, f); e.target.value = ''; });

    // Editor de producto
    const fp = $('#formProducto');
    fp.addEventListener('input', e => { if (e.target.matches('[data-ed="precio"],[data-ed="descuento"],[data-ed="codigo"]')) actualizarFinalEditor(); });
    fp.addEventListener('change', e => { if (e.target.id === 'inputFotosEd') agregarFotosEditor(e.target.files); });
    fp.addEventListener('click', e => {
      const q = e.target.closest('[data-quitar-foto]'), h = e.target.closest('[data-hacer-principal]');
      if (q || h) {
        e.preventDefault(); leerEditor();
        const fotos = [edicion.imagen, ...edicion.galeria].filter(Boolean);
        if (q) fotos.splice(Number(q.dataset.quitarFoto), 1);
        if (h) { const i = Number(h.dataset.hacerPrincipal); fotos.unshift(fotos.splice(i, 1)[0]); }
        edicion.imagen = fotos[0] || ''; edicion.galeria = fotos.slice(1);
        renderEditor();
      }
      if (e.target.id === 'agregarUrlFoto') {
        e.preventDefault(); leerEditor();
        const u = VJ.urlSegura($('#urlFotoEd').value);
        if (!u || !/^https:/.test(u)) { aviso('Pega una URL que empiece con https:// y termine en una imagen.'); return; }
        if (!edicion.imagen) edicion.imagen = u; else edicion.galeria.push(u);
        renderEditor();
      }
    });
    fp.addEventListener('dragover', e => { const z = e.target.closest('#zonaFotos'); if (z) { e.preventDefault(); z.classList.add('activa'); } });
    fp.addEventListener('dragleave', e => { const z = e.target.closest('#zonaFotos'); if (z) z.classList.remove('activa'); });
    fp.addEventListener('drop', e => { const z = e.target.closest('#zonaFotos'); if (z) { e.preventDefault(); agregarFotosEditor(e.dataTransfer.files); } });
    $('#guardarProducto').addEventListener('click', guardarEditor);

    // Promociones
    $('#btnPromoMes').addEventListener('click', () => { const m = mesActual(); abrirPromo(null, { titulo: `Promociones de ${m.nombre}`, desde: m.desde, hasta: m.hasta }); });
    $('#btnPromoNueva').addEventListener('click', () => { const m = mesActual(1); abrirPromo(null, { desde: m.desde, hasta: m.hasta }); });
    $('#listaPromos').addEventListener('click', e => {
      const b = e.target.closest('[data-pr]'); if (!b) return;
      const id = b.closest('[data-promo-id]').dataset.promoId; const p = promos.find(x => x.id === id); if (!p) return;
      const a = b.dataset.pr;
      if (a === 'editar') abrirPromo(id);
      if (a === 'activar') { p.activo = !p.activo; reindexar(); renderTodo(); marcarCambios(); }
      if (a === 'duplicar') { const m = mesActual(1); const c = { ...JSON.parse(JSON.stringify(p)), id: idPromoUnico(p.titulo + ' copia'), titulo: p.titulo + ' (copia)', desde: m.desde, hasta: m.hasta }; promos.unshift(c); reindexar(); renderTodo(); marcarCambios(); }
      if (a === 'ver') { vista.q = ''; $('#fBuscar').value = ''; activarTab('productos'); seleccion.clear(); p.productos.forEach(x => porId.has(x) && seleccion.add(x)); vista.rapido = ''; renderTabla(); aviso(`${seleccion.size} productos de la promoción quedaron seleccionados.`); }
      if (a === 'borrar' && confirm(`¿Eliminar la promoción “${p.titulo || p.id}”?`)) { promos = promos.filter(x => x.id !== id); reindexar(); renderTodo(); marcarCambios(); }
    });
    const fpr = $('#formPromo');
    fpr.addEventListener('input', VJ.debounce(e => { if (e.target.id === 'buscarPromoProd') buscarParaPromo(e.target.value); }, 150));
    fpr.addEventListener('click', e => {
      const ag = e.target.closest('[data-agregar-prod]'), qt = e.target.closest('[data-quitar-prod]'), todos = e.target.closest('[data-agregar-todos]'), qb = e.target.closest('[data-quitar-banner]');
      if (!ag && !qt && !todos && !qb) return;
      e.preventDefault(); leerEditorPromo();
      const q = $('#buscarPromoProd') ? $('#buscarPromoProd').value : '';
      if (ag) edicionPromo.productos = [...new Set([...edicionPromo.productos, Number(ag.dataset.agregarProd)])];
      if (todos) edicionPromo.productos = [...new Set([...edicionPromo.productos, ...($('#resultadosPromo')._lista || []).map(p => p.id)])];
      if (qt) edicionPromo.productos = edicionPromo.productos.filter(id => id !== Number(qt.dataset.quitarProd));
      if (qb) edicionPromo[qb.dataset.quitarBanner === 'movil' ? 'imagenMovil' : 'imagen'] = '';
      renderEditorPromo();
      if (q) { $('#buscarPromoProd').value = q; buscarParaPromo(q); $('#buscarPromoProd').focus(); }
    });
    fpr.addEventListener('change', async e => {
      const inp = e.target.closest('[data-banner]'); if (!inp || !inp.files[0]) return;
      leerEditorPromo();
      const movil = inp.dataset.banner === 'movil';
      try {
        const idTmp = edicionPromo.id || idPromoUnico(edicionPromo.titulo || 'promo');
        const ruta = await prepararFotoPromo(idTmp, inp.files[0], movil);
        edicionPromo[movil ? 'imagenMovil' : 'imagen'] = ruta;
        renderEditorPromo();
      } catch (err) { aviso('No se pudo procesar la imagen: ' + err.message); }
    });
    $('#guardarPromo').addEventListener('click', guardarPromo);
    $('#excelDescuentos').addEventListener('change', e => { if (e.target.files[0]) analizarDescuentos(e.target.files[0]); });
    $('#vistaDescuentos').addEventListener('click', e => {
      if (e.target.id === 'aplicarDescuentos') aplicarDescuentos();
      if (e.target.id === 'cancelarDescuentos') { planDesc = null; $('#vistaDescuentos').innerHTML = ''; $('#excelDescuentos').value = ''; }
    });

    // Importar
    $('#excelProductos').addEventListener('change', e => { if (e.target.files[0]) analizarImport(e.target.files[0]); });
    $$('input[name="modoImport"]').forEach(r => r.addEventListener('change', () => { const f = $('#excelProductos').files[0]; if (f) analizarImport(f); }));
    $('#vistaImport').addEventListener('click', e => {
      if (e.target.id === 'aplicarImport') aplicarImport();
      if (e.target.id === 'cancelarImport') { planImport = null; $('#vistaImport').innerHTML = ''; $('#excelProductos').value = ''; }
    });
    $('#btnExportar').addEventListener('click', exportarExcel);

    // Fotos en lote
    $('#lotesFotos').addEventListener('change', e => { if (e.target.files.length) analizarFotos(e.target.files); });
    $('#vistaFotos').addEventListener('change', e => {
      const s = e.target.closest('[data-foto-lote]'); if (!s) return;
      const x = planFotos[Number(s.dataset.fotoLote)]; x.id = s.value ? Number(s.value) : null; x.por = s.value ? 'manual' : '';
      const ok = planFotos.filter(y => y.id).length; const b = $('#aplicarFotos'); b.disabled = !ok; b.textContent = `Asignar ${ok} foto${ok === 1 ? '' : 's'}`;
    });
    $('#vistaFotos').addEventListener('click', e => {
      if (e.target.id === 'aplicarFotos') aplicarFotos();
      if (e.target.id === 'cancelarFotos') { planFotos.forEach(x => URL.revokeObjectURL(x.url)); planFotos = []; $('#vistaFotos').innerHTML = ''; $('#lotesFotos').value = ''; }
    });

    // Conexión y respaldo
    $('#btnGuardarCfg').addEventListener('click', guardarCfg);
    $('#btnRecargarGH').addEventListener('click', recargarDesdeGH);
    $('#btnRespaldo').addEventListener('click', descargarRespaldo);
    $('#archivoRespaldo').addEventListener('change', e => { if (e.target.files[0]) restaurarRespaldo(e.target.files[0]); e.target.value = ''; });

    // Hojas
    document.addEventListener('click', e => {
      if (e.target.closest('[data-cerrar]') || e.target.id === 'velo') cerrarHojas();
      if (e.target.id === 'irConexion') { cerrarHojas(); activarTab('conexion'); }
      if (e.target.id === 'confirmarPublicar') publicar();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarHojas(); });
    window.addEventListener('beforeunload', e => { if (!saliendo && estadoCambios().sucio) { e.preventDefault(); e.returnValue = ''; } });
  }

  /* ---------- Inicio ---------- */
  async function iniciar() {
    if (iniciado) return; iniciado = true;
    eventos(); cargarFormCfg();
    $('#filasProductos').innerHTML = '<div class="vacio-adm" style="margin:12px">Cargando productos…</div>';
    try {
      if (hayConexion()) {
        try { await cargar(true); }
        catch (e) { aviso('No se pudo leer desde GitHub (' + e.message + '). Se cargó la versión del sitio.', 6000); await cargar(false); }
      } else await cargar(false);
    } catch (e) {
      $('#filasProductos').innerHTML = `<div class="vacio-adm" style="margin:12px">No se pudieron cargar los productos: ${esc(e.message)}</div>`;
      return;
    }
    renderTodo(); marcarCambios(); ofrecerBorrador();
    if (!hayConexion()) aviso('Configura la conexión con GitHub (pestaña “Conexión y respaldo”) para poder publicar.', 5000);
  }

  // Sesión abierta en esta pestaña (al final, cuando todo está definido)
  sesion.removeItem('vj_admin'); // marca de la versión anterior
  const rolGuardado = sesion.getItem('vj_admin_rol');
  if (ROLES[rolGuardado] && claveSesion) entrar(rolGuardado);
  else if (claveSesion) VJ.esClaveAcceso(claveSesion).then(valida => {
    // Viene del catálogo con la clave de acceso: no se pide otra, solo la fase
    if (!valida) return;
    $('#pasoClave').hidden = true; $('#pasoFase').hidden = false;
    const f = $('#pasoFase .fase'); f && f.focus();
  });
})();
