/* =========================================================================
   Digimarket · Catálogo público (lectura de precios.json + promociones.json)
   ========================================================================= */
(function () {
  'use strict';
  const { TIENDA, CATEGORIAS, esc, dinero, dineroPartes, nombreCategoria } = VJ;
  const $ = (s, el = document) => el.querySelector(s);
  const POR_PAGINA = 60;
  const CLAVE_PEDIDO = 'vj_pedido_v2';
  const AVISO_DOCUMENTO = TIENDA.avisoDocumento;
  let anteriores = [], registrando = false, falloLocal = false;
  const local = VJ.almacen('localStorage');
  const mqEscritorio = matchMedia('(min-width: 1024px)');
  const mqMovil = matchMedia('(max-width: 479px)');
  const reducirMov = matchMedia('(prefers-reduced-motion: reduce)');

  /* ---------- Estado ---------- */
  let productos = [], stockPendiente = false;
  const porId = new Map();
  const textoBusq = new Map();
  let promos = [];
  let idxPromos = new Map();
  let especiales = [], vendedores = [];
  let tasa = null; // { tasa, fecha, ... } o null si no hay tasa publicada
  const enBs = usd => tasa ? VJ.dineroBs(VJ.bolivares(usd, tasa.tasa)) : '';
  let vendedorDesbloqueado = null, intentosFallidos = 0, bloqueoHasta = 0, responsableTecleado = '';
  const precios = new Map(); // id → resultado de VJ.precioFinal (caché)

  const estado = { q: '', cat: '', marcas: new Set(), min: '', max: '', desc: 0, disp: false, orden: 'relevancia', pag: 1, promo: '', ofertas: false };
  let pedido = { items: {}, cliente: {} };
  let avisosPedido = [];

  /* ---------- Carga de datos ---------- */
  async function cargarJSON(url) {
    const r = await fetch(url, { cache: 'no-cache' });
    if (!r.ok) throw new Error(url + ' respondió ' + r.status);
    return { data: await r.json(), fecha: r.headers.get('last-modified') };
  }

  function aplicarStockEnVivo(mapa) {
    const cambios = new Set();
    let cambiaDisponibilidad = false;
    if (!mapa || typeof mapa !== 'object') return { cambios, cambiaDisponibilidad };
    for (const [idTxt, cant] of Object.entries(mapa)) {
      const p = porId.get(Number(idTxt)), n = Number(cant);
      if (p && Number.isFinite(n) && n >= 0 && p.stock !== Math.floor(n)) {
        if ((p.stock > 0) !== (Math.floor(n) > 0)) cambiaDisponibilidad = true;
        p.stock = Math.floor(n);
        cambios.add(p.id);
      }
    }
    return { cambios, cambiaDisponibilidad };
  }
  async function refrescarStockEnVivo() {
    if (!VJ.urlConector()) return;
    try {
      const r = await VJ.conector('pv.stock', {}, 12000);
      aplicarStockEnVivo(r.stock);
    } catch (e) { /* mantiene el stock local si el conector no responde */ }
  }
  async function cargarDatos() {
    const [rp, rpr, resp, rven, rtasa] = await Promise.allSettled([cargarJSON(TIENDA.archivoProductos), cargarJSON(TIENDA.archivoPromociones), cargarJSON(TIENDA.archivoEspeciales), cargarJSON(TIENDA.archivoVendedores), cargarJSON(TIENDA.archivoTasa)]);
    if (rp.status !== 'fulfilled') throw rp.reason;
    const { productos: lista } = VJ.normalizarInventario(rp.value.data);
    // Los artículos ocultos permanecen en Inventario, fuera de los índices públicos.
    productos = lista.filter(p => !p.oculto);
    porId.clear(); textoBusq.clear();
    for (const p of productos) { porId.set(p.id, p); textoBusq.set(p.id, VJ.textoIndexable(p)); }
    promos = rpr.status === 'fulfilled' ? VJ.normalizarPromociones(rpr.value.data) : [];
    especiales = resp.status === 'fulfilled' ? VJ.normalizarEspeciales(resp.value.data).filter(e => porId.has(e.producto)) : [];
    vendedores = rven.status === 'fulfilled' ? VJ.normalizarVendedores(rven.value.data).filter(v => v.activo && v.hash && v.sal) : [];
    idxPromos = VJ.indicePromos([...promos, ...VJ.especialesComoPromos(especiales)]);
    tasa = rtasa.status === 'fulfilled' ? VJ.normalizarTasa(rtasa.value.data) : null;
    mostrarTasa();
    precios.clear();
    for (const p of productos) precios.set(p.id, VJ.precioFinal(p, idxPromos));
    const f = rp.value.fecha ? new Date(rp.value.fecha) : new Date();
    $('#actualizado').textContent = f.toLocaleString('es-VE', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
    $('#totalProductos').textContent = productos.length.toLocaleString('es-VE');
  }

  function fechaTasa() {
    if (!tasa || !tasa.fecha) return '';
    return tasa.fecha.split('-').reverse().join('/');
  }
  function mostrarTasa() {
    const chip = $('#tasaChip'), pie = $('#tasaPie');
    if (!tasa) { chip.hidden = true; pie.textContent = 'Precios en USD'; return; }
    const vieja = VJ.diasDesde(tasa.fecha) > TIENDA.tasaVieja;
    const txt = `(tipo de cambio oficial bcv): ${VJ.dineroBs(tasa.tasa)} por $${tasa.fecha ? ' al ' + fechaTasa() : ''}`;
    chip.hidden = false; chip.textContent = txt; chip.classList.toggle('vieja', vieja);
    chip.title = vieja ? 'Esta tasa no es de hoy. El monto definitivo se calcula con la tasa BCV del día del pago.' : 'Monto en bolívares referencial. El definitivo se calcula con la tasa BCV del día del pago.';
    pie.textContent = `Precios en USD y en bolívares · ${txt}`;
  }

  /* ---------- URL ↔ estado (enlaces compartibles) ---------- */
  function leerURL() {
    const u = new URLSearchParams(location.search);
    estado.q = u.get('q') || '';
    estado.cat = VJ.CATEGORIAS.some(c => c.id === u.get('cat')) ? u.get('cat') : '';
    estado.marcas = new Set((u.get('marca') || '').split('~').filter(Boolean));
    estado.min = u.get('min') || '';
    estado.max = u.get('max') || '';
    estado.desc = [0, 1, 10, 25, 50].includes(Number(u.get('desc'))) ? Number(u.get('desc')) : 0;
    estado.disp = u.get('disp') === '1';
    estado.orden = u.get('orden') || 'relevancia';
    estado.pag = Math.max(1, parseInt(u.get('pag'), 10) || 1);
    estado.promo = u.get('promo') || '';
    estado.ofertas = u.get('ofertas') === '1';
    return Number(u.get('p')) || 0;
  }
  function escribirURL(push) {
    const u = new URLSearchParams();
    if (estado.q) u.set('q', estado.q);
    if (estado.cat) u.set('cat', estado.cat);
    if (estado.marcas.size) u.set('marca', [...estado.marcas].join('~'));
    if (estado.min) u.set('min', estado.min);
    if (estado.max) u.set('max', estado.max);
    if (estado.desc) u.set('desc', estado.desc);
    if (estado.disp) u.set('disp', '1');
    if (estado.orden !== 'relevancia') u.set('orden', estado.orden);
    if (estado.pag > 1) u.set('pag', estado.pag);
    if (estado.promo) u.set('promo', estado.promo);
    if (estado.ofertas) u.set('ofertas', '1');
    const url = location.pathname + (u.toString() ? '?' + u : '');
    history[push ? 'pushState' : 'replaceState'](null, '', url);
  }
  const hayFiltros = () => !!(estado.q || estado.cat || estado.marcas.size || estado.min || estado.max || estado.desc || estado.disp || estado.promo || estado.ofertas);

  /* ---------- Filtrado y orden ---------- */
  function filtrar(excluir) {
    const terms = VJ.terminosBusqueda(estado.q);
    const min = VJ.parseNumero(estado.min), max = VJ.parseNumero(estado.max);
    const promo = estado.promo ? promos.find(p => p.id === estado.promo) : null;
    const enPromo = promo ? new Set(promo.productos) : null;
    return productos.filter(p => {
      const pr = precios.get(p.id);
      if (terms.length) { const t = textoBusq.get(p.id); for (const w of terms) if (!t.includes(w)) return false; }
      if (excluir !== 'cat' && estado.cat && p.categoria !== estado.cat) return false;
      if (excluir !== 'marca' && estado.marcas.size && !estado.marcas.has(p.marca)) return false;
      if (p.precio <= 0 && (!isNaN(min) || !isNaN(max) || estado.desc || estado.ofertas)) return false;
      if (!isNaN(min) && pr.final < min) return false;
      if (!isNaN(max) && pr.final > max) return false;
      if (estado.desc && pr.descuento < Math.max(estado.desc, 0.1)) return false;
      if (estado.ofertas && pr.descuento <= 0) return false;
      if (estado.disp && p.stock <= 0) return false;
      if (enPromo && !enPromo.has(p.id)) return false;
      return true;
    });
  }

  const compararNombre = new Intl.Collator('es').compare;
  function ordenar(lista) {
    const o = estado.orden;
    const nom = (a, b) => compararNombre(a.producto, b.producto);
    const pf = id => precios.get(id);
    const cmp = {
      'precio-asc': (a, b) => pf(a.id).final - pf(b.id).final || nom(a, b),
      'precio-desc': (a, b) => pf(b.id).final - pf(a.id).final || nom(a, b),
      'descuento-desc': (a, b) => pf(b.id).descuento - pf(a.id).descuento || nom(a, b),
      'producto-asc': nom,
      'producto-desc': (a, b) => nom(b, a),
      'stock-desc': (a, b) => b.stock - a.stock || nom(a, b)
    }[o];
    if (cmp) return lista.sort(cmp);
    // Relevancia: disponibles → destacados → con descuento → coincidencia al inicio del nombre → A-Z
    const terms = VJ.terminosBusqueda(estado.q);
    const codigoBuscado = VJ.claveCodigo(estado.q);
    const puntos = p => {
      let s = 0;
      if (p.stock > 0) s += 1000;
      if (p.destacado) s += 300;
      s += Math.min(pf(p.id).descuento, 90) * 2;
      if (terms.length) {
        const n = VJ.normTexto(p.producto);
        if (n.startsWith(terms[0])) s += 120;
        else if (n.includes(' ' + terms[0])) s += 60;
        if (VJ.normTexto(p.marca).startsWith(terms[0])) s += 40;
        if (p.codigo && VJ.claveCodigo(p.codigo) === codigoBuscado) s += 2000;
      }
      return s;
    };
    const cache = new Map(lista.map(p => [p.id, puntos(p)]));
    return lista.sort((a, b) => cache.get(b.id) - cache.get(a.id) || nom(a, b));
  }

  /* ---------- Plantillas ---------- */
  const PALETAS = { 'despensa': ['#fff2e6', '#c2410c'], 'bebidas': ['#e8f1ff', '#0033a0'], 'lacteos-embutidos': ['#fdf3e7', '#9a3412'], 'snacks-dulces': ['#fdecee', '#b5000c'], 'desayuno-cafe': ['#f5eee6', '#7c4a1e'], 'limpieza-hogar': ['#e8f7f4', '#0f766e'], 'cuidado-personal': ['#f3eefc', '#6d28d9'], 'bebes': ['#e9f6ff', '#0369a1'], 'otros': ['#eef1f6', '#475569'] };
  function marcadorSVG(p) {
    const [bg, fg] = PALETAS[p.categoria] || PALETAS.otros;
    const ini = (VJ.normTexto(p.marca || p.producto).split(' ').filter(Boolean).slice(0, 2).map(w => w[0]).join('') || '?').slice(0, 2);
    return `<svg class="placeholder" viewBox="0 0 100 100" role="img" aria-label="Sin foto: ${esc(p.producto)}"><rect width="100" height="100" rx="10" fill="${bg}"/><path d="M12 72c18 16 50 18 76-6" stroke="${fg}" stroke-opacity=".18" stroke-width="7" fill="none" stroke-linecap="round"/><text x="50" y="54" text-anchor="middle" font-family="Baloo 2, Figtree, sans-serif" font-size="30" font-weight="800" fill="${fg}">${esc(ini)}</text><text x="50" y="72" text-anchor="middle" font-family="Figtree, sans-serif" font-size="7.5" font-weight="600" fill="${fg}" fill-opacity=".75">${esc(nombreCategoria(p.categoria).toUpperCase())}</text></svg>`;
  }
  function imagenHTML(p, src, alt, eager) {
    const u = VJ.urlSegura(src);
    if (!u) return marcadorSVG(p);
    return `<img src="${esc(u)}" alt="${esc(alt || p.producto)}" ${eager ? '' : 'loading="lazy"'} decoding="async" data-fallback="${p.id}">`;
  }
  function precioHTML(valor) {
    const { entero, decimales } = dineroPartes(valor);
    return `<div class="precio" aria-label="${dinero(valor)}"><span class="simbolo">$</span><span class="entero">${entero}</span><span class="decimales">${decimales}</span></div>`;
  }
  const precioPendienteHTML = '<strong class="precio">Precio pendiente</strong>';
  const sePuedePedir = p => p.stock > 0 && p.precio > 0;

  function controlesCompra(p, detalle = false) {
    const agregarTexto = detalle ? 'Agregar al pedido' : 'Agregar';
    if (!sePuedePedir(p)) {
      return `<button class="btn-agregar" data-accion="agregar" disabled>${p.stock > 0 ? agregarTexto : 'Agotado'}</button>`;
    }
    return `<div class="cantidad">
      <button type="button" data-accion="menos" aria-label="Restar uno">−</button>
      <input type="number" inputmode="numeric" min="1" max="${p.stock}" value="1" aria-label="Cantidad de ${esc(p.producto)}">
      <button type="button" data-accion="mas" aria-label="Sumar uno">+</button>
    </div>
    <button class="btn-agregar" data-accion="agregar">${agregarTexto}</button>`;
  }

  function tarjetaHTML(p) {
    const pr = precios.get(p.id);
    const enCarrito = pedido.items[p.id]?.q;
    const descuento = p.precio > 0 && pr.descuento > 0;
    return `<article class="tarjeta${descuento ? ' con-descuento' : ''}${p.stock <= 0 ? ' agotado' : ''}" data-id="${p.id}">
      <button class="foto" data-accion="ver" aria-label="Ver detalle de ${esc(p.producto)}">
        ${p.destacado ? '<span class="insignia-dest">Destacado</span>' : ''}
        ${imagenHTML(p, p.imagen)}
      </button>
      <div class="cuerpo">
        <button class="nombre" data-accion="ver">${esc(p.producto)}</button>
        <div class="meta"><span>${esc(p.marca)}</span>${p.codigo ? `<span class="codigo">Cód. ${esc(p.codigo)}</span>` : ''}</div>
        <p class="unidad-venta">${p.unidad ? `Se vende por <strong>${esc(VJ.nombreUnidad(p.unidad))}</strong>` : 'Unidad de venta por confirmar'}</p>
        ${p.precio > 0 ? `${precioHTML(pr.final)}
          <div class="bs" data-importe-bs${tasa ? '' : ' hidden'}>${enBs(pr.final)}</div>
          ${pr.descuento ? `<div class="antes">Antes <s>${dinero(pr.base)}</s><span class="sep"> · </span><span class="ahorro">Ahorras ${dinero(pr.ahorro)}</span></div>` : ''}` : precioPendienteHTML}
        ${descuento ? `<strong class="descuento-tarjeta">${String(pr.descuento).replace('.', ',')}% de descuento</strong>` : ''}
        <span class="en-pedido"${enCarrito ? '' : ' hidden'}>${enCarrito ? `${enCarrito} en tu pedido` : ''}</span>
        <div class="acciones">${controlesCompra(p)}</div>
      </div>
    </article>`;
  }
  const esqueleto = n => Array.from({ length: n }, () => '<div class="tarjeta esqueleto" aria-hidden="true"><div class="foto"></div><div class="cuerpo"><div class="linea"></div><div class="linea" style="width:60%"></div><div class="linea" style="width:40%;height:22px"></div></div></div>').join('');

  /* ---------- Barra de categorías ---------- */
  function renderCategorias() {
    const hayOfertas = productos.some(p => precios.get(p.id).descuento > 0);
    const chips = [`<button class="chip" data-cat="" aria-pressed="${!estado.cat && !estado.ofertas && !estado.promo}">Todo</button>`];
    if (hayOfertas) chips.push(`<button class="chip oferta" data-ofertas="1" aria-pressed="${estado.ofertas}">Ofertas del mes</button>`);
    const presentes = new Set(productos.map(p => p.categoria));
    for (const c of CATEGORIAS) if (presentes.has(c.id)) chips.push(`<button class="chip" data-cat="${c.id}" aria-pressed="${estado.cat === c.id}">${esc(c.nombre)}</button>`);
    $('#barraCategorias').innerHTML = chips.join('');
    const sel = $('#buscarCategoria');
    sel.innerHTML = '<option value="">Todo</option>' + CATEGORIAS.filter(c => presentes.has(c.id)).map(c => `<option value="${c.id}">${esc(c.nombre)}</option>`).join('');
    sel.value = estado.cat;
  }

  /* ---------- Promociones (carrusel) ---------- */
  let autoPromo = null, indicePromo = 0, usuarioTocoPromo = false;
  function arteBanner(color) {
    // Evoca el logo: trazo de la "V" + curva + punto
    const curva = color === 'rojo' ? '#0033a0' : '#e30613';
    const v = color === 'rojo' ? '#f2434d' : '#1d4fc4';
    return `<svg class="banner-arte" viewBox="0 0 1600 460" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
      <path d="M1130 -30 L1290 520" stroke="${v}" stroke-width="120" stroke-linecap="round"/>
      <path d="M940 330 C1050 470 1330 440 1470 60" stroke="${curva}" stroke-width="44" fill="none" stroke-linecap="round"/>
      <circle cx="1500" cy="-2" r="40" fill="${curva}"/>
    </svg>`;
  }
  function fechaCorta(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('es-VE', { day: 'numeric', month: 'long' });
  }
  function renderPromos() {
    const activas = VJ.promosActivas(promos)
      .filter(p => !p.productos.length || p.productos.some(id => porId.has(id)));
    const sec = $('#seccionPromos');
    if (!activas.length || hayFiltros()) { sec.hidden = true; detenerAuto(); return; }
    sec.hidden = false;
    $('#pistaPromos').innerHTML = activas.map(p => {
      const img = VJ.urlSegura(p.imagen), imgM = VJ.urlSegura(p.imagenMovil);
      const fechas = p.hasta ? `Válido hasta el ${fechaCorta(p.hasta)}` : '';
      const nProd = p.productos.filter(id => porId.has(id)).length;
      const cta = nProd ? `<span class="banner-cta">Ver ${nProd} producto${nProd === 1 ? '' : 's'}</span>` : '';
      if (img || imgM) {
        return `<button class="banner solo-imagen ${p.color}" data-promo="${esc(p.id)}" aria-label="${esc(p.titulo || 'Promoción')}${fechas ? '. ' + esc(fechas) : ''}">
          <picture>${imgM ? `<source media="(max-width: 767px)" srcset="${esc(imgM)}">` : ''}<img class="banner-img" src="${esc(img || imgM)}" alt="${esc(p.titulo)}" loading="eager"></picture>${cta}</button>`;
      }
      return `<button class="banner ${p.color}" data-promo="${esc(p.id)}">
        ${arteBanner(p.color)}
        <div class="banner-contenido">
          ${p.etiqueta ? `<span class="banner-etiqueta">${esc(p.etiqueta)}</span>` : (p.descuento ? `<span class="banner-etiqueta">-${p.descuento}%</span>` : '')}
          <h2>${esc(p.titulo || 'Promoción del mes')}</h2>
          ${p.descripcion ? `<p>${esc(p.descripcion)}</p>` : ''}
          ${fechas ? `<span class="banner-fechas">${esc(fechas)}</span>` : ''}
          ${cta}
        </div></button>`;
    }).join('');
    const multi = activas.length > 1;
    $('#promoPrev').hidden = $('#promoNext').hidden = !multi;
    $('#puntosPromos').innerHTML = multi ? activas.map((p, i) => `<button aria-label="Ir a la promoción ${i + 1}" data-ir="${i}" aria-current="${i === 0}"></button>`).join('') : '';
    indicePromo = 0;
    iniciarAuto();
  }
  function irPromo(i, suave = true) {
    const pista = $('#pistaPromos'); const n = pista.children.length; if (!n) return;
    indicePromo = (i + n) % n;
    pista.scrollTo({ left: pista.clientWidth * indicePromo, behavior: suave && !reducirMov.matches ? 'smooth' : 'auto' });
  }
  function iniciarAuto() {
    detenerAuto();
    if (reducirMov.matches || usuarioTocoPromo || $('#pistaPromos').children.length < 2) return;
    autoPromo = setInterval(() => { if (!document.hidden) irPromo(indicePromo + 1); }, 7000);
  }
  function detenerAuto() { clearInterval(autoPromo); autoPromo = null; }

  /* ---------- Banner rotativo: descuentos especiales del mes ---------- */
  let espIdx = 0, espPausado = false, espEnPausa = false, espClave = '';
  function especialesVisibles() {
    return VJ.promosActivas(VJ.especialesComoPromos(especiales))
      .map(e => ({ e, p: porId.get(e.productos[0]) }))
      .filter(x => x.p && sePuedePedir(x.p) && precios.get(x.p.id).descuento > 0);
  }
  function renderEspeciales() {
    const sec = $('#seccionEspeciales');
    const lista = hayFiltros() ? [] : especialesVisibles();
    if (!lista.length) { sec.hidden = true; espClave = ''; return; }
    const clave = (tasa?.tasa || 0) + '|' + lista.map(x => x.e.id + ':' + precios.get(x.p.id).finalC).join('|');
    if (clave === espClave && !sec.hidden) return; // ya está en pantalla: no reinicia la rotación
    espClave = clave; sec.hidden = false;
    $('#espPista').innerHTML = lista.map(({ e, p }, i) => {
      const pr = precios.get(p.id);
      return `<article class="esp-slide${i === 0 ? ' activa' : ''}" data-id="${p.id}" role="group" aria-roledescription="diapositiva" aria-label="${i + 1} de ${lista.length}"${i === 0 ? '' : ' aria-hidden="true" inert'}>
        <button class="esp-foto" data-accion="ver" aria-label="Ver ${esc(p.producto)}">${imagenHTML(p, p.imagen)}</button>
        <div class="esp-info">
          <span class="esp-kicker">Descuento especial del mes</span>
          <div class="esp-fila"><span class="esp-pct">-${pr.descuento}%</span><div><h3>${esc(p.producto)}</h3><span class="esp-marca">${esc(p.marca)}</span></div></div>
          <p class="esp-desc">${esc(e.descripcion)}</p>
          <div class="esp-precios"><span class="esp-ahora">${dinero(pr.final)}</span><s>${dinero(pr.base)}</s><span class="ahorro">Ahorras ${dinero(pr.ahorro)}</span></div>
          <div class="bs" data-importe-bs${tasa ? '' : ' hidden'}>${enBs(pr.final)}</div>
          <div class="esp-acc"><button class="btn btn-primario" data-esp-agregar>Agregar al pedido</button><button class="btn" data-accion="ver">Ver producto</button></div>
          ${e.hasta ? `<small class="esp-vence">Válido hasta el ${esc(fechaCorta(e.hasta))} o hasta agotar existencias</small>` : ''}
        </div>
      </article>`;
    }).join('');
    const multi = lista.length > 1;
    $('#espPuntos').innerHTML = multi ? lista.map((x, i) => `<button data-esp-ir="${i}" aria-label="Ir al descuento ${i + 1}" aria-current="${i === 0}"></button>`).join('') : '';
    ['#espPrev', '#espNext', '#espPausa'].forEach(s => { $(s).hidden = !multi; });
    $('#espProgreso').hidden = !multi || reducirMov.matches;
    if (reducirMov.matches) espPausado = true; // sin rotación automática si se pidió menos movimiento
    espIdx = 0; reiniciarBarraEsp(); estadoPausaEsp();
  }
  function irEsp(i, porUsuario) {
    const slides = [...$('#espPista').children]; const n = slides.length; if (n < 2) return;
    const anterior = espIdx;
    espIdx = (i + n) % n;
    slides.forEach((s, k) => {
      const on = k === espIdx;
      s.classList.toggle('activa', on);
      s.classList.toggle('sale', k === anterior && !on);
      s.toggleAttribute('inert', !on);
      if (on) s.removeAttribute('aria-hidden'); else s.setAttribute('aria-hidden', 'true');
    });
    document.querySelectorAll('#espPuntos button').forEach((b, k) => b.setAttribute('aria-current', k === espIdx));
    if (porUsuario) $('#espPista').setAttribute('aria-live', 'polite');
    reiniciarBarraEsp();
  }
  function reiniciarBarraEsp() {
    const b = $('#espBarra'); b.classList.remove('corre'); void b.offsetWidth; b.classList.add('corre');
    estadoPausaEsp();
  }
  function estadoPausaEsp() {
    const parado = espPausado || espEnPausa || document.hidden;
    $('#espBarra').classList.toggle('pausada', parado);
    const btn = $('#espPausa');
    if (btn.dataset.estado === String(espPausado)) { $('#espPista').setAttribute('aria-live', espPausado ? 'polite' : 'off'); return; }
    btn.dataset.estado = String(espPausado); // solo se redibuja si cambia (si no, el clic se pierde)
    btn.setAttribute('aria-label', espPausado ? 'Reanudar la rotación' : 'Pausar la rotación');
    btn.innerHTML = espPausado
      ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
      : '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';
    $('#espPista').setAttribute('aria-live', espPausado ? 'polite' : 'off');
  }

  /* ---------- Fila de ofertas ---------- */
  function renderOfertas() {
    const sec = $('#seccionOfertas');
    if (hayFiltros()) { sec.hidden = true; return; }
    let lista = productos.filter(p => precios.get(p.id).descuento > 0 && sePuedePedir(p))
      .sort((a, b) => precios.get(b.id).descuento - precios.get(a.id).descuento).slice(0, 24);
    let titulo = 'Ofertas del mes';
    if (!lista.length) { lista = productos.filter(p => p.destacado && sePuedePedir(p)).slice(0, 24); titulo = 'Destacados'; }
    if (!lista.length) { sec.hidden = true; return; }
    sec.hidden = false;
    $('#tituloOfertas').textContent = titulo;
    $('#verOfertas').dataset.modo = titulo === 'Destacados' ? 'destacados' : 'ofertas';
    $('#verOfertas').hidden = titulo === 'Destacados';
    $('#filaOfertas').innerHTML = lista.map(tarjetaHTML).join('');
  }

  /* ---------- Filtros ---------- */
  function contar(lista, campo) {
    const m = new Map();
    for (const p of lista) m.set(p[campo], (m.get(p[campo]) || 0) + 1);
    return m;
  }
  function filtrosHTML() {
    const porCat = contar(filtrar('cat'), 'categoria');
    const porMarca = contar(filtrar('marca'), 'marca');
    const marcas = [...porMarca.entries()].concat([...estado.marcas].filter(m => !porMarca.has(m)).map(m => [m, 0]))
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const descOps = [[0, 'Todos'], [1, 'Con descuento'], [10, '10% o más'], [25, '25% o más'], [50, '50% o más']];
    return `
      <div class="filtro-grupo"><h3>Categoría</h3>
        <label class="opcion"><input type="radio" name="f-cat" value="" ${!estado.cat ? 'checked' : ''}><span>Todas</span></label>
        ${CATEGORIAS.filter(c => porCat.has(c.id) || estado.cat === c.id).map(c => `<label class="opcion"><input type="radio" name="f-cat" value="${c.id}" ${estado.cat === c.id ? 'checked' : ''}><span>${esc(c.nombre)}</span><small>${porCat.get(c.id) || 0}</small></label>`).join('')}
      </div>
      <div class="filtro-grupo"><h3>Marca</h3>
        <input class="marca-buscar" type="search" placeholder="Buscar marca" aria-label="Buscar marca" data-buscar-marca>
        <div class="lista-marcas">
          ${marcas.map(([m, n]) => `<label class="opcion" data-marca-nombre="${esc(VJ.normTexto(m))}"><input type="checkbox" data-f-marca value="${esc(m)}" ${estado.marcas.has(m) ? 'checked' : ''}><span>${esc(m || 'Sin marca')}</span><small>${n}</small></label>`).join('')}
        </div>
      </div>
      <div class="filtro-grupo"><h3>Precio (USD)</h3>
        <div class="rango">
          <input type="text" inputmode="decimal" placeholder="Mín" value="${esc(estado.min)}" data-f-min aria-label="Precio mínimo">
          <span>–</span>
          <input type="text" inputmode="decimal" placeholder="Máx" value="${esc(estado.max)}" data-f-max aria-label="Precio máximo">
        </div>
      </div>
      <div class="filtro-grupo"><h3>Descuento</h3>
        ${descOps.map(([v, t]) => `<label class="opcion"><input type="radio" name="f-desc" value="${v}" ${estado.desc === v ? 'checked' : ''}><span>${t}</span></label>`).join('')}
      </div>
      <div class="filtro-grupo"><h3>Disponibilidad</h3>
        <label class="opcion"><input type="checkbox" data-f-disp ${estado.disp ? 'checked' : ''}><span>Ocultar agotados</span></label>
      </div>
      <button class="btn-limpiar" type="button" data-limpiar>Limpiar filtros</button>`;
  }
  const claveFiltros = 'vj_filtros_ocultos';
  let filtrosOcultos = local.getItem(claveFiltros) === '1';
  function configurarFiltros() {
    const escritorio = mqEscritorio.matches, abierto = escritorio && !filtrosOcultos;
    const boton = $('#abrirFiltros');
    $('#catalogo').classList.toggle('sin-filtros', escritorio && filtrosOcultos);
    $('#filtrosLateral').hidden = !abierto;
    $('#textoFiltros').textContent = escritorio ? (abierto ? 'Ocultar filtros' : 'Mostrar filtros') : 'Filtros';
    boton.setAttribute('aria-controls', escritorio ? 'filtrosLateral' : 'hojaFiltros');
    if (escritorio) {
      boton.removeAttribute('aria-haspopup');
      boton.setAttribute('aria-expanded', String(abierto));
      $('#filtrosHoja').replaceChildren();
    } else {
      boton.removeAttribute('aria-expanded');
      boton.setAttribute('aria-haspopup', 'dialog');
      $('#filtrosLateral').replaceChildren();
    }
  }
  function renderFiltros() {
    if (mqEscritorio.matches && filtrosOcultos) return;
    $(mqEscritorio.matches ? '#filtrosLateral' : '#filtrosHoja').innerHTML = filtrosHTML();
  }
  function numFiltros() {
    return (estado.cat ? 1 : 0) + estado.marcas.size + (estado.min || estado.max ? 1 : 0) + (estado.desc ? 1 : 0) + (estado.disp ? 1 : 0) + (estado.promo ? 1 : 0) + (estado.ofertas ? 1 : 0);
  }
  function renderChips() {
    const chips = [];
    const x = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';
    if (estado.q) chips.push(['q', `“${estado.q}”`]);
    if (estado.promo) { const p = promos.find(pp => pp.id === estado.promo); chips.push(['promo', 'Promoción: ' + (p ? p.titulo || p.id : estado.promo)]); }
    if (estado.ofertas) chips.push(['ofertas', 'Ofertas del mes']);
    if (estado.cat) chips.push(['cat', nombreCategoria(estado.cat)]);
    for (const m of estado.marcas) chips.push(['marca:' + m, m]);
    if (estado.min || estado.max) chips.push(['precio', `$${estado.min || '0'} – ${estado.max ? '$' + estado.max : 'más'}`]);
    if (estado.desc) chips.push(['desc', estado.desc === 1 ? 'Con descuento' : `${estado.desc}% o más`]);
    if (estado.disp) chips.push(['disp', 'Sin agotados']);
    $('#chipsActivos').innerHTML = chips.map(([k, t]) => `<button class="chip-activo" data-quitar="${esc(k)}" aria-label="Quitar filtro ${esc(t)}">${esc(t)} ${x}</button>`).join('')
      + (chips.length > 1 ? '<button class="enlace" data-limpiar>Limpiar todo</button>' : '');
    const n = numFiltros();
    const b = $('#numFiltros'); b.hidden = !n; b.textContent = n;
  }

  /* ---------- Listado ---------- */
  function tituloListado() {
    if (estado.promo) { const p = promos.find(pp => pp.id === estado.promo); return p ? (p.titulo || 'Promoción') : 'Promoción'; }
    if (estado.ofertas) return 'Ofertas del mes';
    if (estado.q) return `Resultados para “${estado.q}”`;
    if (estado.cat) return nombreCategoria(estado.cat);
    return '';
  }
  // Solo al pasar de página se conserva la lista ya filtrada y ordenada.
  let resultados = [];
  function renderListado(soloPagina = false) {
    if (!soloPagina) resultados = ordenar(filtrar());
    const total = resultados.length;
    const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
    estado.pag = Math.min(estado.pag, paginas);
    const ini = (estado.pag - 1) * POR_PAGINA;
    const pagina = resultados.slice(ini, ini + POR_PAGINA);
    const titulo = $('#tituloListado');
    titulo.textContent = tituloListado();
    titulo.parentElement.hidden = !titulo.textContent;
    $('#totalResultados').innerHTML = total
      ? `<strong>${(ini + 1).toLocaleString('es-VE')}–${(ini + pagina.length).toLocaleString('es-VE')}</strong> de <strong>${total.toLocaleString('es-VE')}</strong> productos`
      : 'Sin resultados';
    const grid = $('#grid');
    grid.setAttribute('aria-busy', 'false');
    grid.innerHTML = total ? pagina.map(tarjetaHTML).join('')
      : `<div class="vacio" style="grid-column:1/-1"><h3>No encontramos productos con esos filtros</h3><p>Prueba con otra palabra, revisa la ortografía o quita algún filtro.</p><button class="btn btn-azul" data-limpiar>Limpiar filtros</button></div>`;
    renderPaginacion(paginas);
  }
  function renderPaginacion(paginas) {
    const nav = $('#paginacion');
    if (paginas <= 1) { nav.innerHTML = ''; return; }
    const p = estado.pag, ventana = mqMovil.matches ? 1 : 2;
    const nums = new Set([1, paginas]);
    for (let i = p - ventana; i <= p + ventana; i++) if (i > 1 && i < paginas) nums.add(i);
    const orden = [...nums].sort((a, b) => a - b);
    let html = `<button data-pag="${p - 1}" ${p <= 1 ? 'disabled' : ''} aria-label="Página anterior">‹ <span class="sr-only">Anterior</span></button>`;
    let prev = 0;
    for (const n of orden) {
      if (n - prev > 1) html += '<span class="puntos">…</span>';
      html += `<button data-pag="${n}" ${n === p ? 'aria-current="page"' : ''}>${n}</button>`;
      prev = n;
    }
    html += `<button data-pag="${p + 1}" ${p >= paginas ? 'disabled' : ''} aria-label="Página siguiente"><span class="sr-only">Siguiente</span> ›</button>`;
    nav.innerHTML = html;
  }

  function render(opts = {}) {
    if (!opts.soloListado && !opts.soloResultados) {
      renderCategorias();
      renderPromos();
      renderEspeciales();
      renderOfertas();
    }
    if (!opts.soloListado) {
      if (mqEscritorio.matches || $('#hojaFiltros').classList.contains('abierta')) renderFiltros();
      renderChips();
    }
    renderListado(opts.soloPagina);
    escribirURL(opts.push);
    if (opts.scroll) $('#catalogo').scrollIntoView({ behavior: reducirMov.matches ? 'auto' : 'smooth', block: 'start' });
  }
  function aplicar(cambios, opts = {}) {
    const unico = Object.keys(cambios).length === 1;
    const soloListado = unico && ('pag' in cambios || 'orden' in cambios);
    const ocultos = hayFiltros();
    Object.assign(estado, cambios);
    if (!('pag' in cambios)) estado.pag = 1;
    // La barra de categorías y los carruseles no cambian entre dos búsquedas.
    render({ ...opts, soloListado, soloPagina: unico && 'pag' in cambios,
      soloResultados: unico && 'q' in cambios && ocultos && hayFiltros() });
  }

  /* ---------- Detalle ---------- */
  function abrirDetalle(id) {
    const p = porId.get(id); if (!p) return;
    pintarDetalle(p);
    abrirHoja('#hojaDetalle');
    const u = new URL(location.href); u.searchParams.set('p', id); history.replaceState(null, '', u);
  }
  function pintarDetalle(p) {
    const pr = precios.get(p.id), st = VJ.estadoStock(p.stock);
    const fotos = [p.imagen, ...p.galeria].map(u => VJ.urlSegura(u)).filter(Boolean);
    const promoTxt = pr.promo && pr.fuente === 'promo' ? `<span class="promo-nota">${esc(pr.promo.especial ? 'Descuento especial: ' + pr.promo.descripcion : (pr.promo.titulo || 'Promoción'))}${pr.promo.hasta ? ' · hasta el ' + esc(fechaCorta(pr.promo.hasta)) : ''}</span>` : '';
    $('#contenidoDetalle').innerHTML = `
      <div class="detalle tarjeta-detalle" data-id="${p.id}">
        <div>
          <div class="galeria-principal">${p.precio > 0 && pr.descuento ? `<span class="insignia-desc">-${pr.descuento}%</span>` : ''}<span id="fotoGrande">${fotos.length ? imagenHTML(p, fotos[0], p.producto, true) : marcadorSVG(p)}</span></div>
          ${fotos.length > 1 ? `<div class="miniaturas">${fotos.map((f, i) => `<button data-foto="${esc(f)}" aria-current="${i === 0}" aria-label="Foto ${i + 1}"><img src="${esc(f)}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}
        </div>
        <div>
          <div class="meta" style="margin-bottom:6px"><span>${esc(p.marca)}</span><span>·</span><span>${esc(nombreCategoria(p.categoria))}</span></div>
          <h3>${esc(p.producto)}</h3>
          <div style="margin-top:12px" class="${p.precio > 0 && pr.descuento ? 'con-descuento' : ''}">
            ${p.precio > 0 ? `
            ${pr.descuento ? `<div style="color:var(--rojo-700);font-weight:800;font-size:15px">-${pr.descuento}% de descuento</div>` : ''}
            <div style="${pr.descuento ? 'color:var(--rojo-700)' : ''}">${precioHTML(pr.final)}</div>
            <div class="bs bs-grande"${tasa ? '' : ' hidden'}><span data-importe-bs>${enBs(pr.final)}</span><small> · tasa BCV <span data-fecha-bcv>${esc(fechaTasa())}</span></small></div>
            ${pr.descuento ? `<div class="antes">Precio regular <s>${dinero(pr.base)}</s> · <span class="ahorro">Ahorras ${dinero(pr.ahorro)}</span></div>` : ''}
            ${promoTxt}` : precioPendienteHTML}
          </div>
          <div class="stock ${st.clase}" style="margin-top:10px;font-size:14px">${st.texto}${p.stock > 0 ? ` · Existencias: ${p.stock.toLocaleString('es-VE')}` : ''}</div>
          <div class="acciones" style="margin-top:14px">${controlesCompra(p, true)}</div>
          <dl class="ficha">
            ${p.codigo ? `<dt>Código</dt><dd>${esc(p.codigo)}</dd>` : ''}
            <dt>Marca</dt><dd>${esc(p.marca || '—')}</dd>
            <dt>Categoría</dt><dd>${esc(nombreCategoria(p.categoria))}${p.sublinea ? ' · ' + esc(p.sublinea) : ''}</dd>
            <dt>Unidad de venta</dt><dd>${esc(VJ.nombreUnidad(p.unidad) || 'Por confirmar')}</dd>
          </dl>
          ${p.descripcion ? `<p class="descripcion">${esc(p.descripcion)}</p>` : ''}
        </div>
      </div>`;
  }

  /* ---------- Pedido (carrito) ---------- */
  function identificacionCliente(c = {}) {
    return { asesor: c.asesor || '', documento: c.documento || '', codigo: c.codigo || '' };
  }
  let directorio, perfilActivo, peticionPerfil, modoAnterior = false;
  function cargarDirectorio() {
    if (!directorio) directorio = VJ.conector('pv.asesores', {}, 90000).then(r => r.asesores).catch(async error => {
      // Los catálogos ya desplegados siguen tomando pedidos durante la actualización de Apps Script.
      const ping = await VJ.conector('ping', {});
      if (ping.version === '2.0') { modoAnterior = true; return []; }
      directorio = null;
      throw error;
    }).catch(error => { directorio = null; throw error; });
    return directorio;
  }
  const clavePerfil = c => JSON.stringify([c.asesor, c.documento, c.codigo]);
  async function verificarPerfil(c) {
    const clave = clavePerfil(c);
    if (perfilActivo?.clave === clave) return perfilActivo.perfil;
    if (peticionPerfil?.clave !== clave) {
      const consulta = VJ.conector('pv.perfil', identificacionCliente(c)).then(r => {
        if (clavePerfil(pedido.cliente) === clave) perfilActivo = { clave, perfil: r.perfil };
        return r.perfil;
      }).finally(() => { if (peticionPerfil?.clave === clave) peticionPerfil = null; });
      peticionPerfil = { clave, consulta };
    }
    return peticionPerfil.consulta;
  }
  async function mostrarPerfil() {
    const c = identificacionCliente(pedido.cliente), clave = clavePerfil(c), salida = $('#perfilMaestro');
    if (!salida || modoAnterior) return;
    salida.textContent = '';
    if (!c.asesor || c.documento.trim().length < 5 || !c.codigo.trim()) return;
    salida.textContent = 'Buscando el perfil…';
    try {
      const p = await verificarPerfil(c);
      if (clavePerfil(pedido.cliente) === clave && salida.isConnected)
        salida.textContent = [p.nombre, p.documento, p.asesor, p.zona, VJ.textoSector(p.sector), 'Día de visita: ' + Visitas.texto(p.diaVisita)].filter(Boolean).join(' · ');
    } catch (e) {
      if (clavePerfil(pedido.cliente) === clave && salida.isConnected) salida.textContent = e.message;
    }
  }
  const consultarPerfilAlEscribir = VJ.debounce(mostrarPerfil, 450);
  async function prepararPerfil() {
    const selector = $('[data-cliente="asesor"]');
    if (!selector) return;
    try {
      const lista = await cargarDirectorio();
      if (!selector.isConnected) return;
      if (modoAnterior) {
        selector.closest('label').hidden = true;
        $('#perfilMaestro').textContent = 'El conector actual verifica el perfil y muestra el vendedor al enviar el pedido.';
        return;
      }
      selector.replaceChildren(new Option('Selecciona tu vendedor', ''));
      for (const nombre of lista) selector.add(new Option(nombre, nombre));
      selector.value = pedido.cliente.asesor || '';
      if (!selector.value && pedido.cliente.asesor) {
        pedido.cliente.asesor = ''; perfilActivo = null; guardarPedido();
      }
      selector.disabled = false;
      mostrarPerfil();
    } catch (e) {
      if (selector.isConnected) $('#perfilMaestro').textContent = e.message;
    }
  }
  let envioAnterior = false;
  let resultadoRif = null, consultaRif = null, confirmacionRif = '';
  const rifActual = () => String(pedido.cliente.documento || '').toUpperCase().replace(/[.\s-]/g, '');
  let esperaRif, ultimoPerfilRif = null;
  function limpiarRif(editando = false) {
    clearTimeout(esperaRif);
    if (!editando) ultimoPerfilRif = null;
    const cobertura = $('#contenidoCarrito .cobertura-prepedido');
    if (cobertura) cobertura.hidden = false;
    resultadoRif = null;
    consultaRif = null;
    confirmacionRif = '';
  }
  function perfilRifActual() {
    return resultadoRif?.rif === rifActual() ? resultadoRif.perfil : null;
  }
  function habilitarEnvioRif() {
    const boton = $('[data-vendedor="registrar"]');
    const perfil = perfilRifActual();
    if (!boton) return;
    boton.disabled = stockPendiente || registrando || (!envioAnterior && (!perfil?.habilitado || confirmacionRif !== perfil.confirmacion));
    boton.textContent = stockPendiente ? 'Actualizando existencias…' : 'Enviar pedido al vendedor';
  }
  function presentarPerfilRif(salida, perfil) {
    const cobertura = $('#contenidoCarrito .cobertura-prepedido');
    if (cobertura) cobertura.hidden = true;
    salida.innerHTML = `<dl class="ficha-cliente"><dt>Cliente</dt><dd>${esc(perfil.nombre)}</dd><dt>Este es tu vendedor</dt><dd>${esc(perfil.asesor)}</dd>
      <dt>Zona de cobertura</dt><dd>${esc(perfil.zona || 'Pendiente del maestro')}</dd>
      <dt>Sector</dt><dd>${esc(VJ.textoSector(perfil.sector) || 'Pendiente del maestro')}</dd>
      <dt>Día de visita</dt><dd>${esc(Visitas.texto(perfil.diaVisita))}</dd></dl>`;
    if (!Visitas.leer(perfil.diaVisita)?.length) {
      const actualizar = document.createElement('button');
      actualizar.type = 'button';
      actualizar.id = 'actualizarVisita';
      actualizar.className = 'btn btn-mini';
      actualizar.textContent = 'Actualizar día de visita';
      actualizar.onclick = () => {
        if (registrando || pedido.registro || perfil !== perfilRifActual()) return;
        limpiarRif();
        buscarPorRif();
      };
      salida.append(actualizar);
    }
    if (!perfil.habilitado) {
      salida.insertAdjacentHTML('beforeend', '<p>Tu perfil está pendiente de activación. Contacta a tu vendedor.</p>');
    } else {
      const etiqueta = document.createElement('label');
      const aceptar = document.createElement('input');
      aceptar.type = 'checkbox';
      aceptar.id = 'confirmarVendedorRif';
      aceptar.checked = confirmacionRif === perfil.confirmacion;
      aceptar.onchange = () => {
        if (perfil !== perfilRifActual()) return;
        confirmacionRif = aceptar.checked ? perfil.confirmacion : '';
        habilitarEnvioRif();
      };
      etiqueta.append(aceptar, ' Confirmo que este es mi vendedor');
      salida.append(etiqueta);
    }
    habilitarEnvioRif();
  }
  async function buscarPorRif() {
    clearTimeout(esperaRif);
    const salida = $('#perfilMaestro'), rif = rifActual();
    if (!salida || envioAnterior) return;
    habilitarEnvioRif();
    if (!/^[A-Z]?[0-9]{8,10}[A-Z0-9]{0,3}$/.test(rif)) {
      salida.textContent = rif ? 'Escribe todos los dígitos del RIF. La letra inicial es opcional.' : '';
      return;
    }
    // Solo el último resultado en esta pestaña. Cambiar de RIF exige confirmar
    // de nuevo al vendedor, y el registro valida la asignación en el servidor.
    if (!resultadoRif && ultimoPerfilRif?.rif === rif && Date.now() < ultimoPerfilRif.hasta)
      resultadoRif = ultimoPerfilRif;
    if (perfilRifActual()) { presentarPerfilRif(salida, resultadoRif.perfil); return; }
    if (consultaRif?.rif === rif && consultaRif.salida === salida) return;
    salida.textContent = 'Buscando el cliente en el maestro…';
    if (consultaRif?.rif !== rif)
      consultaRif = { rif, promesa: VJ.conector('pv.perfilRif', { documento: rif }) };
    const consulta = consultaRif;
    consulta.salida = salida;
    const vigente = () => salida.isConnected && !envioAnterior && consulta === consultaRif && rif === rifActual();
    try {
      const { perfil } = await consulta.promesa;
      if (!vigente()) return;
      resultadoRif = ultimoPerfilRif = { rif, perfil, hasta: Date.now() + 30000 };
      presentarPerfilRif(salida, perfil);
    } catch (err) {
      if (!vigente()) return;
      let conectorAnterior = false;
      if (/Acceso privado no válido|Operación desconocida|acción desconocida/i.test(err.message)) {
        try {
          const ping = await VJ.conector('ping', {});
          if (!vigente()) return;
          conectorAnterior = ['2.0', '2.1'].includes(ping.version);
        } catch { /* Un problema de conexión permite reintentar la consulta. */ }
      }
      if (!vigente()) return;
      salida.textContent = conectorAnterior ? 'La consulta por RIF está pendiente de activación en el servidor.' : err.message;
      if (/^[0-9]/.test(rif) && err.message === 'Escribe el RIF completo tal como figura en tu perfil.')
        salida.textContent = 'Agrega la letra inicial de tu RIF. El servidor todavía requiere el tipo de persona.';
      if (/^No encontramos ese RIF en el maestro/i.test(err.message)) {
        salida.append(' Elige tu zona de cobertura para contactar a un vendedor.');
      }
      const boton = document.createElement('button');
      boton.type = 'button'; boton.className = 'btn btn-mini';
      boton.textContent = conectorAnterior ? 'Usar el envío anterior' : 'Volver a buscar';
      boton.onclick = () => {
        if (conectorAnterior) { envioAnterior = true; renderCarrito(); }
        else buscarPorRif();
      };
      salida.append(' ', boton);
    } finally {
      if (consultaRif === consulta && salida.isConnected) consultaRif = null;
    }
  }
  function programarConsultaRif(inmediata) {
    clearTimeout(esperaRif);
    if (inmediata || ultimoPerfilRif?.rif === rifActual()) buscarPorRif();
    else esperaRif = setTimeout(buscarPorRif, 220);
  }
  function guardarPedido() {
    const vacio = !pedido.registro && !Object.keys(pedido.items).length && !Object.values(pedido.cliente).some(Boolean) && !pedido.descPedido;
    return PVLocal.guardar('carrito', vacio ? null : pedido).then(() => {
      local.removeItem(CLAVE_PEDIDO);
      local.setItem('vj_pedido_revision', crypto.randomUUID());
    }).catch(() => {
      if (!falloLocal) aviso('Este navegador conservará el pedido solo mientras esta pestaña esté abierta.');
      falloLocal = true;
    });
  }
  async function cargarPedido() {
    try {
      const legado = local.getItem(CLAVE_PEDIDO);
      const d = await PVLocal.leer('carrito') || JSON.parse(legado || 'null');
      if (d && d.items) {
        pedido = { ...d, cliente: identificacionCliente(d.cliente) };
        if (legado || (!d.registro && ['telefono','nombre','direccion','nota'].some(k => k in (d.cliente || {}))))
          await guardarPedido();
      }
      const cola = local.getItem('vj_prepedidos_pendientes');
      anteriores = await PVLocal.leer('anteriores') || JSON.parse(cola || '[]');
      if (cola) { await PVLocal.guardar('anteriores',anteriores); local.removeItem('vj_prepedidos_pendientes'); }
    } catch (e) { falloLocal = true; }
    // Pedido de la versión anterior (sessionStorage) — se migra si existe
    try {
      const viejo = JSON.parse(sessionStorage.getItem('digimarket_cart_v1') || 'null');
      if (viejo && !Object.keys(pedido.items).length) {
        for (const [id, it] of Object.entries(viejo)) pedido.items[id] = { q: it.qty, firma: VJ.firmaProducto(it), nombre: it.producto, precioC: VJ.centavos(it.precio) };
      }
      sessionStorage.removeItem('digimarket_cart_v1');
    } catch (e) {}
  }
  // Compara cada línea guardada con el inventario actual: si el ID ya no
  // corresponde al mismo producto (firma distinta) se elimina en vez de cruzarlo.
  function reconciliarPedido() {
    if (pedido.registro) return; // un prepedido registrado queda congelado tal como se registró
    for (const [idTxt, it] of Object.entries(pedido.items)) {
      const p = porId.get(Number(idTxt));
      if (!p || (it.firma && it.firma !== VJ.firmaProducto(p))) {
        avisosPedido.push(`“${it.nombre || 'Un producto'}” ya no está en el catálogo y se quitó del pedido.`);
        delete pedido.items[idTxt]; continue;
      }
      // Un borrador guardado puede tener más existencias en vivo que en el
      // archivo publicado. Esperar la respuesta antes de recortarlo o borrarlo.
      if (!stockPendiente && p.stock <= 0) { avisosPedido.push(`“${p.producto}” se agotó y se quitó del pedido.`); delete pedido.items[idTxt]; continue; }
      if (p.precio <= 0) {
        avisosPedido.push(`“${p.producto}” tiene precio pendiente y se quitó del pedido.`);
        delete pedido.items[idTxt]; continue;
      }
      if (!stockPendiente && it.q > p.stock) { avisosPedido.push(`Solo quedan ${p.stock} de “${p.producto}”; ajustamos la cantidad.`); it.q = p.stock; }
      const actual = precios.get(p.id).finalC;
      if (it.precioC != null && it.precioC !== actual) avisosPedido.push(`El precio de “${p.producto}” cambió a ${dinero(actual / 100)}.`);
      it.precioC = actual; it.firma = VJ.firmaProducto(p); it.nombre = p.producto;
    }
    // Descuentos de vendedor: el vendedor debe seguir activo y dentro de su tope
    const conDv = Object.values(pedido.items).filter(it => it.dvActivo);
    if (conDv.length || pedido.descPedido > 0) {
      const v = pedido.vendedor && (String(pedido.vendedor.id || '').startsWith('resp-') ? { ...pedido.vendedor, maxDescuento: TIENDA.topeClavePanel } : vendedores.find(x => x.id === pedido.vendedor.id));
      if (!v) {
        conDv.forEach(it => { it.dvActivo = false; it.dv = 0; });
        pedido.descPedido = 0; pedido.vendedor = null;
        avisosPedido.push('Se quitaron los descuentos de vendedor porque quien los autorizó ya no está activo.');
      } else {
        conDv.forEach(it => { if (it.dv > v.maxDescuento) { it.dv = v.maxDescuento; avisosPedido.push(`Un descuento de vendedor se ajustó al tope de ${v.maxDescuento}%.`); } });
        if (pedido.descPedido > v.maxDescuento) { pedido.descPedido = v.maxDescuento; avisosPedido.push(`El descuento sobre el pedido se ajustó al tope de ${v.maxDescuento}%.`); }
        pedido.vendedor = { id: v.id, nombre: v.nombre };
      }
    } else pedido.vendedor = null;
    guardarPedido();
  }
  const lineasPedido = () => Object.entries(pedido.items).map(([id, it]) => ({ p: porId.get(Number(id)), q: it.q, it })).filter(l => l.p && sePuedePedir(l.p));
  // Precio de una línea: precio del catálogo y, encima, el descuento de vendedor si está activo
  function precioLinea(p, it) {
    const pr = precios.get(p.id);
    const dv = it && it.dvActivo ? VJ.limitarDescuento(it.dv) : 0;
    return { pr, dv, unitC: dv ? VJ.precioConVendedor(pr.finalC, dv) : pr.finalC };
  }
  function totales() {
    let unidades = 0, baseC = 0, catC = 0, finalC = 0;
    for (const { p, q, it } of lineasPedido()) {
      const { pr, unitC } = precioLinea(p, it);
      unidades += q; baseC += VJ.centavos(pr.base) * q; catC += pr.finalC * q; finalC += unitC * q;
    }
    // Descuento sobre el pedido: se aplica al total después de los descuentos por producto
    const pct = VJ.limitarDescuento(pedido.descPedido || 0);
    const pedC = Math.round(finalC * pct / 100);
    const totalC = finalC - pedC;
    return { unidades, base: baseC / 100, final: totalC / 100, ahorro: (baseC - catC) / 100, vendedor: (catC - finalC) / 100,
      pedidoPct: pct, pedido: pedC / 100, descTotal: (baseC - totalC) / 100, descTotalPct: baseC ? Math.round((baseC - totalC) / baseC * 1000) / 10 : 0 };
  }
  function actualizarContador(saltar) {
    const c = $('#contadorCarrito'); const n = pedido.registro ? pedido.registro.totales.unidades : totales().unidades;
    c.hidden = !n; c.textContent = n > 999 ? '999+' : n;
    for (const etiqueta of document.querySelectorAll('.tarjeta .en-pedido')) {
      const q = pedido.items[etiqueta.closest('[data-id]').dataset.id]?.q;
      const texto = q ? `${q} en tu pedido` : '';
      if (etiqueta.textContent !== texto) {
        etiqueta.textContent = texto;
        etiqueta.hidden = !q;
      }
    }
    if (saltar && !reducirMov.matches) { c.classList.remove('salto'); void c.offsetWidth; c.classList.add('salto'); }
  }
  function agregar(id, q) {
    const p = porId.get(id); if (!p || !sePuedePedir(p)) return false;
    if (registrando) return false;
    if (pedido.registro) { aviso('Hay un prepedido registrado y bloqueado. Ábrelo en “Mi pedido” y pulsa “Nuevo pedido” para empezar otro.', 4200); return false; }
    const it = pedido.items[id] || { q: 0 };
    const nuevo = Math.min(p.stock, it.q + q);
    if (it.q + q > p.stock) aviso(`Solo hay ${p.stock} unidades de este producto.`);
    pedido.items[id] = { ...it, q: nuevo, firma: VJ.firmaProducto(p), nombre: p.producto, precioC: precios.get(id).finalC };
    guardarPedido(); actualizarContador(true);
    return true;
  }
  function cambiarCantidad(id, q) {
    const p = porId.get(id); if (!p || !pedido.items[id] || pedido.registro) return;
    if (q <= 0) delete pedido.items[id];
    else pedido.items[id].q = Math.min(q, p.stock);
    guardarPedido(); actualizarContador(); renderCarrito();
  }
  /* ---------- Prepedido: datos congelados para mostrar, enviar y registrar ---------- */
  function snapshotPedido() {
    if (pedido.registro) return pedido.registro;
    const lineas = lineasPedido().map(({ p, q, it }) => {
      const { pr, dv, unitC } = precioLinea(p, it);
      return { id: p.id, codigo: p.codigo, producto: p.producto, marca: p.marca, unidad: p.unidad, q, precioBase: pr.base, descCatalogo: pr.descuento, precioCatalogo: pr.finalC / 100, dv, precioFinal: unitC / 100, totalLinea: unitC * q / 100 };
    });
    const perfil = envioAnterior ? (perfilActivo?.clave === clavePerfil(pedido.cliente) ? perfilActivo.perfil : null) : perfilRifActual();
    const asignacion = perfil && { asesor: perfil.asesor, zona: perfil.zona, sector: perfil.sector, diaVisita: perfil.diaVisita };
    return { dia: Visitas.diaPedido({registrado_en:new Date()}), lineas, asignacion, totales: totales(), descPedido: VJ.limitarDescuento(pedido.descPedido || 0), tasa: tasa ? { tasa: tasa.tasa, fecha: tasa.fecha } : null, cliente: { ...identificacionCliente(pedido.cliente), nombre: perfil?.nombre || '' }, vendedor: pedido.vendedor || null };
  }
  const bsDe = (usd, s) => s.tasa ? VJ.dineroBs(VJ.bolivares(usd, s.tasa.tasa)) : '';
  const fechaLarga = iso => { try { return new Date(iso).toLocaleString('es-VE', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); } catch (e) { return ''; } };

  function cajaVendedor() {
    const v = vendedorDesbloqueado;
    if (v) return `<div class="caja-vendedor abierta">
        <div class="cv-texto"><strong><svg class="candado abierto" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path class="arco" d="M8 11V8a4 4 0 0 1 7.5-2"/></svg> Descuentos activos</strong><span>Responsable: <b class="responsable">${esc(v.nombre)}</b> · hasta ${v.maxDescuento}% por producto. Marca «Descuento» en el producto e indica el porcentaje.</span></div>
        <div class="cv-acciones"><button class="btn btn-mini" data-vendedor="bloquear">Bloquear</button></div></div>`;
    const espera = Math.ceil((bloqueoHasta - Date.now()) / 1000);
    const nombres = vendedores.map(x => `<option value="${esc(x.nombre)}">`).join('');
    return `<div class="caja-vendedor" id="cajaVendedor">
        <div class="cv-texto"><strong><svg class="candado" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path class="arco" d="M8 11V8a4 4 0 0 1 8 0v3"/></svg> Descuento del responsable</strong><span>${pedido.vendedor ? `Descuentos autorizados por ${esc(pedido.vendedor.nombre)}. Para cambiar los descuentos, desbloquea de nuevo.` : 'Ingresa los datos de quien autoriza el descuento.'}</span></div>
        <div class="fila-clave">
          <label class="campo"><span>Responsable del descuento</span>
            <input id="responsableDesc" list="listaResponsables" placeholder="Nombre y apellido" enterkeyhint="next" autocomplete="off" value="${esc(responsableTecleado)}" ${espera > 0 ? 'disabled' : ''}>
          </label>
          <datalist id="listaResponsables">${nombres}</datalist>
          <label class="campo"><span>Clave del responsable</span>
            <input type="password" id="claveVendedor" enterkeyhint="go" autocomplete="off" aria-describedby="errorClave" ${espera > 0 ? 'disabled' : ''}>
          </label>
          <button class="btn btn-azul" data-vendedor="desbloquear" ${espera > 0 ? 'disabled' : ''}>Desbloquear</button>
        </div>
        <div class="error-clave" id="errorClave" aria-live="polite">${espera > 0 ? `Demasiados intentos. Espera ${espera} segundos.` : ''}</div></div>`;
  }
  function resumenHTML(s, ajuste = '') {
    const t = s.totales;
    return `<h3 class="titulo-resumen">Resumen del prepedido</h3>${ajuste}<div class="resumen">
        <div><span>Artículos</span><strong>${t.unidades.toLocaleString('es-VE')}</strong></div>
        ${t.ahorro > 0 || t.vendedor > 0 ? `<div><span>Subtotal</span><span>${dinero(t.base)}</span></div>` : ''}
        ${t.ahorro > 0 ? `<div class="ahorro-total"><span>Ahorro por promociones</span><span>-${dinero(t.ahorro)}</span></div>` : ''}
        ${t.vendedor > 0 ? `<div class="ahorro-total"><span>Descuento por producto</span><span>-${dinero(t.vendedor)}</span></div>` : ''}
        ${t.pedido > 0 ? `<div class="ahorro-total"><span>Descuento sobre el pedido (-${t.pedidoPct}%)</span><span>-${dinero(t.pedido)}</span></div>` : ''}
        ${t.descTotal > 0 ? `<div class="desc-total"><span>Descuento total del pedido<small>${t.descTotalPct}% del subtotal${s.tasa ? ' · ' + bsDe(t.descTotal, s) : ''}</small></span><strong>-${dinero(t.descTotal)}</strong></div>` : ''}
        ${(t.vendedor > 0 || t.pedido > 0) && s.vendedor ? `<p class="firma-descuento">Responsable del descuento <strong>${esc(s.vendedor.nombre)}</strong></p>` : ''}
        <div class="gran-total"><span>Total</span><span data-tween="usd" data-valor="${t.final}">${dinero(t.final)}</span></div>
        ${s.tasa ? `<div class="total-bs"><span>Total en bolívares</span><strong data-tween="bs" data-valor="${VJ.bolivares(t.final, s.tasa.tasa)}">${bsDe(t.final, s)}</strong><small>Tasa BCV ${VJ.dineroBs(s.tasa.tasa)}${s.tasa.fecha ? ' del ' + esc(s.tasa.fecha.split('-').reverse().join('/')) : ''}. Referencial: se cobra con la tasa del día del pago.</small></div>` : ''}
      </div>`;
  }
  function botonesHTML(registrado) {
    return `<div class="botones-pedido">
        ${registrado ? '' : '<button class="btn btn-primario btn-ancho" data-vendedor="registrar">Enviar pedido al vendedor</button>'}
        ${TIENDA.whatsapp && pedido.registro?.estado === 'enviado' ? '<button class="btn btn-primario btn-ancho" data-pedido="whatsapp">Enviar por WhatsApp</button>' : ''}
        <button class="btn" data-pedido="imagen">${registrado ? 'Descargar pedido' : 'Descargar borrador'}</button>
        <button class="btn" data-pedido="copiar">${registrado ? 'Copiar texto' : 'Copiar borrador'}</button>
        ${registrado ? '<button class="btn btn-azul btn-ancho" data-pedido="nuevo">Nuevo pedido</button>' : '<button class="btn btn-ancho" data-pedido="vaciar">Vaciar pedido</button>'}
      </div>`;
  }
  function notaPedidoHTML(orden) {
    const nota = Visitas.notaPedido(orden);
    return nota ? `<div class="nota-pedido" style="margin:12px 0;padding:10px 12px;border-left:4px solid var(--azul-700);background:#eff4ff;color:#12294e;font-size:14px;overflow-wrap:anywhere"><strong>Nota del pedido</strong><br>${esc(nota).replace(/\n/g, '<br>')}</div>` : '';
  }
  function renderCarritoRegistrado() {
    const r = pedido.registro, c = r.cliente || {};
    $('#contenidoCarrito').innerHTML = `
      <div class="registro-ok ${r.estado === 'enviado' ? '' : 'pendiente'}">
        <div class="ro-sello"><svg class="candado" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path class="arco" d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></div>
        <div><strong>${r.numero ? 'Prepedido ' + esc(r.numero) : 'Prepedido registrado'}</strong>
          <span>${r.asignacion ? 'Asesor ' + esc(r.asignacion.asesor) + ' · Zona ' + esc(r.asignacion.zona || 'Pendiente del maestro') : 'Registro anterior'} · ${esc(fechaLarga(r.registrado_en))}</span>
          ${VJ.textoSector(r.asignacion?.sector) ? `<span>Sector: ${esc(VJ.textoSector(r.asignacion.sector))}</span>` : ''}
          <span>${r.estado === 'enviado' ? 'Pedido guardado. Para solicitar cambios, contacta a tu vendedor.' : 'Registro anterior pendiente. Vincula el perfil del cliente para enviarlo.'}</span>
          ${r.estado === 'enviado' ? '' : '<button class="btn btn-mini" data-pedido="reenviar" style="margin-top:6px">Vincular pedido anterior</button>'}
        </div>
      </div>` + notaPedidoHTML(r) + r.lineas.map(l => {
        const p = porId.get(l.id) || { id: l.id, producto: l.producto, marca: l.marca, categoria: 'otros', imagen: '' };
        return `<div class="linea-pedido congelada" data-id="${l.id}">
          <div class="cab-linea">
            <div class="mini">${imagenHTML(p, p.imagen)}</div>
            <div><div class="n">${esc(l.producto)}</div>
              <div class="s">${esc(l.marca)}${l.codigo ? ' · Cód. ' + esc(l.codigo) : ''} · ${l.q} × ${dinero(l.precioFinal)}${l.descCatalogo ? ` <span class="ahorro">(-${l.descCatalogo}%)</span>` : ''}${l.dv ? ` <span class="dv-sello">vendedor -${l.dv}%</span>` : ''}</div>
            </div>
          </div>
          <div class="total-linea">${dinero(l.totalLinea)}${r.tasa ? `<span class="bs-linea">${bsDe(l.totalLinea, r)}</span>` : ''}</div>
        </div>`;
      }).join('') + `
      <p class="nota">${AVISO_DOCUMENTO}</p><dl class="ficha-cliente"><dt>Documento</dt><dd>${esc(c.documento || 'Pendiente de vincular')}</dd><dt>Cliente</dt><dd>${esc(c.nombre || '—')}</dd>${c.telefono ? `<dt>Teléfono</dt><dd>${esc(c.telefono)}</dd>` : ''}${c.direccion ? `<dt>Dirección</dt><dd>${esc(c.direccion)}</dd>` : ''}</dl>`;
    $('#pieCarrito').innerHTML = resumenHTML(r) + botonesHTML(true);
    animarTotales();
  }
  function renderCarrito(conservarCampos = false) {
    if (pedido.registro) {
      $('#irAlResumen').hidden = false;
      renderCarritoRegistrado(); return;
    }
    const cuerpo = $('#contenidoCarrito'), pie = $('#pieCarrito');
    const lineas = lineasPedido();
    $('#irAlResumen').hidden = !lineas.length;
    const avisos = avisosPedido.length ? `<div class="aviso">${avisosPedido.map(esc).join('<br>')}</div>` : '';
    if (!lineas.length) {
      cuerpo.innerHTML = avisos + `<div class="vacio" style="box-shadow:none"><h3>Tu pedido está vacío</h3><p>Agrega productos desde el catálogo con el botón “Agregar”.</p><button class="btn btn-azul" data-cerrar>Seguir comprando</button></div>`;
      pie.innerHTML = anteriores.length ? `<button class="btn" data-pedido="reenviar">Recuperar pedido anterior pendiente (${anteriores.length})</button>` : ''; return;
    }
    const bloqueado = !vendedorDesbloqueado;
    const descuentosAbiertos = cuerpo.querySelector('.acceso-descuentos')?.open;
    const cobertura = cuerpo.querySelector('.cobertura-prepedido');
    const fichaAnterior = conservarCampos && cuerpo.querySelector('.cliente-prepedido');
    const accesoAnterior = conservarCampos && cuerpo.querySelector('.acceso-descuentos');
    const foco = document.activeElement;
    const fichaCliente = `
      <div class="cliente-prepedido"><h3>Datos del cliente</h3>
        ${envioAnterior ? `<button type="button" class="enlace" id="volverConsultaRif">Volver a la consulta por RIF</button>
        <label class="campo"><span>Vendedor asignado</span><select data-cliente="asesor" disabled><option value="">Cargando vendedores…</option></select></label>
        <label class="campo"><span>Código del cliente</span><input data-cliente="codigo" maxlength="100" value="${esc(pedido.cliente.codigo || '')}" autocomplete="off"></label>
        ` : ''}<label class="campo"><span>${envioAnterior ? 'RIF o cédula del cliente' : 'RIF del cliente'}</span><input data-cliente="documento" enterkeyhint="search" autocapitalize="characters" maxlength="30" value="${esc(pedido.cliente.documento || '')}" placeholder="${envioAnterior ? 'Documento registrado en el maestro' : 'RIF con o sin letra inicial'}" autocomplete="off"></label>
        <div id="perfilMaestro" role="status"></div>
        <p class="nota">${AVISO_DOCUMENTO}</p>
        <div id="estadoEnvioPV" role="status" aria-live="polite"></div>
        <div class="cobertura-prepedido"><div class="alta-selector"></div><a href="alta-cliente.html" class="enlace" target="_blank" rel="noopener noreferrer">Abrir en otra pestaña</a></div>
      </div>`;
    cuerpo.innerHTML = avisos + fichaCliente + (bloqueado ? `<details class="acceso-descuentos" ${descuentosAbiertos ? 'open' : ''}><summary>Descuentos del vendedor</summary>${cajaVendedor()}</details>` : cajaVendedor()) + `<h3 class="titulo-lineas">Productos (${lineas.length})</h3>` + lineas.map(({ p, q, it }) => {
      const { pr, dv, unitC } = precioLinea(p, it);
      const conDesc = pr.descuento || dv;
      return `<div class="linea-pedido tarjeta-linea" data-id="${p.id}">
        <div class="cab-linea">
          <div class="mini">${imagenHTML(p, p.imagen)}</div>
          <div><div class="n">${esc(p.producto)}</div>
            <div class="s">${esc(p.marca)}${p.unidad ? ' · ' + esc(VJ.nombreUnidad(p.unidad)) : ''}${p.codigo ? ' · Cód. ' + esc(p.codigo) : ''}</div>
            <span class="pu">${dinero(unitC / 100)} c/u${pr.descuento ? ` <span class="ahorro">(-${pr.descuento}%)</span>` : ''}</span>
          </div>
        </div>
        <div class="total-linea">${dinero(unitC * q / 100)}${tasa ? `<span class="bs-linea">${enBs(unitC * q / 100)}</span>` : ''}${conDesc ? `<s>${dinero(VJ.centavos(pr.base) * q / 100)}</s>` : ''}</div>
        <div class="cantidad">
          <button type="button" data-linea="menos" aria-label="Restar uno">−</button>
          <input type="number" inputmode="numeric" min="0" max="${p.stock}" value="${q}" data-linea="valor" aria-label="Cantidad de ${esc(p.producto)}">
          <button type="button" data-linea="mas" aria-label="Sumar uno">+</button>
        </div>
        <div class="opciones-linea">
          <div class="precio-fila" ${bloqueado && !it.dvActivo ? 'hidden' : ''}>
            <label class="dv-check${bloqueado ? ' bloqueado' : ''}" title="${bloqueado ? 'Bloqueado: desbloquea con la clave del responsable' : 'Descuento del responsable'}"><input type="checkbox" data-linea="dv-check" ${it.dvActivo ? 'checked' : ''} aria-label="Descuento para ${esc(p.producto)}"><span>${bloqueado ? '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>' : ''}Descuento</span></label>
            <span class="dv-pct${bloqueado ? ' bloqueado' : ''}"><input type="text" inputmode="decimal" data-linea="dv" value="${it.dvActivo && it.dv ? it.dv : ''}" placeholder="0" ${bloqueado ? 'readonly' : ''} aria-label="Porcentaje de descuento para ${esc(p.producto)}">%</span>
          </div>
          <button class="btn-quitar" data-linea="quitar" aria-label="Quitar ${esc(p.producto)}">Quitar</button>
        </div>
      </div>`;
    }).join('');
    const nuevaCobertura = cuerpo.querySelector('.cobertura-prepedido');
    if (fichaAnterior) cuerpo.querySelector('.cliente-prepedido').replaceWith(fichaAnterior);
    else if (cobertura) nuevaCobertura.replaceWith(cobertura);
    else VJContactoZona.montar(nuevaCobertura.querySelector('.alta-selector'));
    if (accesoAnterior) cuerpo.querySelector('.acceso-descuentos')?.replaceWith(accesoAnterior);
    if (conservarCampos && cuerpo.contains(foco)) foco.focus({ preventScroll: true });
    const bloq = !vendedorDesbloqueado;
    const tope = vendedorDesbloqueado ? vendedorDesbloqueado.maxDescuento : TIENDA.topeClavePanel;
    const ajuste = `<div ${bloq && !pedido.descPedido ? 'hidden' : ''} class="desc-pedido${bloq ? ' bloqueado' : ''}">
        <label for="descPedido"><strong>Descuento sobre el pedido</strong><small>${bloq ? 'Bloqueado: desbloquea con el responsable y la clave.' : `Se aplica al total · hasta ${tope}%`}</small></label>
        <span class="dv-pct${bloq ? ' bloqueado' : ''}"><input type="text" inputmode="decimal" id="descPedido" data-desc-pedido value="${pedido.descPedido > 0 ? pedido.descPedido : ''}" placeholder="0" ${bloq ? 'readonly' : ''}>%</span>
      </div>`;
    pie.innerHTML = resumenHTML(snapshotPedido(), ajuste) + botonesHTML(false);
    if (fichaAnterior) habilitarEnvioRif();
    else if (envioAnterior) {
      habilitarEnvioRif();
      $('#volverConsultaRif').onclick = () => { envioAnterior = false; limpiarRif(); renderCarrito(); };
      prepararPerfil();
    } else buscarPorRif();
    animarTotales();
  }
  // Los totales cuentan hasta el nuevo valor (transición numérica)
  const ultimosTotales = {};
  function animarTotales() {
    document.querySelectorAll('#pieCarrito [data-tween]').forEach(el => {
      const tipo = el.dataset.tween, fin = Number(el.dataset.valor) || 0, ini = ultimosTotales[tipo];
      ultimosTotales[tipo] = fin;
      const fmt = n => tipo === 'bs' ? VJ.dineroBs(n) : dinero(n);
      if (ini == null || ini === fin || reducirMov.matches) { el.textContent = fmt(fin); return; }
      el.classList.remove('pulso'); void el.offsetWidth; el.classList.add('pulso');
      const t0 = performance.now(), dur = 420;
      const paso = ahora => {
        const k = Math.min(1, (ahora - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        el.textContent = fmt(Math.round((ini + (fin - ini) * e) * 100) / 100);
        if (k < 1 && el.isConnected) requestAnimationFrame(paso);
      };
      requestAnimationFrame(paso);
    });
  }

  /* ---------- Registro del prepedido en el conector ---------- */
  function dialogo(html, aceptar, alCerrar) {
    return new Promise(ok => {
      const d = document.createElement('dialog'); d.className = 'consent confirmar-prepedido';
      d.setAttribute('aria-labelledby', 'tituloConfirmacion');
      d.innerHTML = `<form method="dialog">${html}<div class="acciones-dlg"><button class="btn" value="no">Cancelar</button><button class="btn btn-primario" value="si">${esc(aceptar)}</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => { if (alCerrar) alCerrar(d); ok(d.returnValue === 'si'); d.remove(); });
      d.showModal();
    });
  }
  async function registrarPrepedido() {
    if (stockPendiente || registrando || pedido.registro) return;
    const sn = snapshotPedido(), c = sn.cliente;
    if (!sn.lineas.length) return;
    const estado = $('#estadoEnvioPV');
    if (envioAnterior && (!c.documento || !c.codigo || c.codigo.trim()==='0')) {
      estado.textContent = AVISO_DOCUMENTO;
      document.querySelector(`[data-cliente="${c.documento?'codigo':'documento'}"]`).focus(); return;
    }
    const asignado = perfilRifActual();
    if (!envioAnterior && (!asignado?.habilitado || asignado.confirmacion !== confirmacionRif)) {
      estado.textContent = 'Busca tu RIF y confirma el vendedor asignado.';
      return;
    }
    registrando = true;
    for (const id of ['#contenidoCarrito','#pieCarrito']) $(id).inert = true;
    const btn = document.querySelector('[data-vendedor="registrar"]');
    if (btn) btn.disabled = true;
    try {
      let perfil = asignado;
      if (envioAnterior) {
        await cargarDirectorio();
        if (!modoAnterior && !c.asesor) throw new Error('Selecciona el vendedor asignado al cliente.');
        perfil = modoAnterior ? null : await verificarPerfil(c);
      }
      const turno = Visitas.programar(sn.dia, perfil?.diaVisita);
      const descuento = sn.lineas.some(l => l.dv>0) || sn.descPedido>0;
      const credencial = descuento ? `<div class="autorizacion-envio"><label class="campo"><span>Clave de autorización del descuento</span><input type="password" id="pvAutorizar" autocomplete="off" aria-describedby="ayudaAutorizacion"></label><small id="ayudaAutorizacion">Usa el acceso privado del asesor o de administración.</small></div>` : '';
      let token = '';
      const ok = await dialogo(`<h2 id="tituloConfirmacion">Enviar pedido al vendedor</h2>
        <dl class="datos-envio">
          ${perfil ? `<dt>Cliente</dt><dd>${esc(perfil.nombre)}</dd><dt>Vendedor</dt><dd>${esc(perfil.asesor)}</dd>
          ${perfil.zona ? `<dt>Zona</dt><dd>${esc(perfil.zona)}</dd>` : ''}
          ${VJ.textoSector(perfil.sector) ? `<dt>Sector</dt><dd>${esc(VJ.textoSector(perfil.sector))}</dd>` : ''}
          <dt>Día de visita</dt><dd>${esc(Visitas.texto(perfil.diaVisita))}</dd>` : ''}
          ${turno ? `<dt>Visita programada</dt><dd>${esc(turno.texto)}</dd>` : ''}
          <dt>Documento</dt><dd>${esc(c.documento)}</dd>
          ${descuento && sn.vendedor ? `<dt>Responsable del descuento</dt><dd>${esc(sn.vendedor.nombre)}</dd>` : ''}
        </dl>
        <div class="importe-envio"><span>Total · ${sn.lineas.length} ${sn.lineas.length === 1 ? 'producto' : 'productos'}</span><strong>${dinero(sn.totales.final)}</strong></div>
        ${credencial}<p class="nota">${AVISO_DOCUMENTO}</p>`,'Confirmar envío', d => {token=d.querySelector('#pvAutorizar')?.value.trim() || '';});
      if (!ok) return;
      if (descuento && !token) throw new Error('Indica el acceso privado que autoriza el descuento.');
      pedido.intento = pedido.intento || crypto.randomUUID();
      await guardarPedido();
      estado.textContent = 'Verificando el perfil y registrando el pedido…';
      const identidad = envioAnterior
        ? { codigo: c.codigo, ...(modoAnterior ? {} : { asesor: c.asesor }) }
        : { vendedorConfirmado: true, confirmacion: confirmacionRif };
      const {orden, stock} = await VJ.conector(envioAnterior ? 'pv.registrar' : 'pv.registrarRif', {
        pedido: { id: pedido.intento, lineas: sn.lineas, descPedido: sn.descPedido, tasa: sn.tasa },
        documento: c.documento, ...identidad, ...(descuento ? { token } : {})
      }, 150000);
      aplicarStockEnVivo(stock);
      pedido.registro = orden; vendedorDesbloqueado = null;
      if (pedido.anterior) {
        anteriores = anteriores.filter(r=>r.id!==pedido.anterior);
        await PVLocal.guardar('anteriores',anteriores).catch(()=>{});
      }
      await guardarPedido(); renderCarrito(); actualizarContador(); renderListado();
    } catch(e) {
      estado.textContent = e.message; aviso(e.message);
      if (/Stock insuficiente/i.test(e.message)) {
        await refrescarStockEnVivo();
        reconciliarPedido(); renderCarrito(); actualizarContador(); renderListado();
      }
      if (!envioAnterior && /asignación del maestro cambió|pendiente de activación|No encontramos ese RIF|Agrega la letra inicial/i.test(e.message)) {
        limpiarRif(); buscarPorRif();
      }
    } finally {
      registrando = false;
      for (const id of ['#contenidoCarrito','#pieCarrito']) $(id).inert = false;
      if (envioAnterior && btn) btn.disabled = false; else habilitarEnvioRif();
    }
  }
  function recuperarAnterior(r) {
    if (!r || !confirm('¿Recuperar las cantidades de este pedido para verificar el perfil y los precios actuales?')) return;
    const items={};
    for (const l of r.lineas || []) items[l.id]={q:l.q,firma:VJ.firmaProducto(l),nombre:l.producto,precioC:VJ.centavos(l.precioCatalogo),dv:l.dv,dvActivo:l.dv>0};
    pedido={items,cliente:identificacionCliente({...r.cliente,...r.asignacion}),descPedido:r.descPedido||0,vendedor:r.vendedor,anterior:r.id};
    reconciliarPedido(); renderCarrito(); actualizarContador();
  }
  async function desbloquearVendedor() {
    const inp = $('#claveVendedor'); if (!inp || Date.now() < bloqueoHasta) return;
    const clave = inp.value;
    if (!clave) { $('#errorClave').textContent = 'Escribe la clave.'; inp.focus(); return; }
    const resp = ($('#responsableDesc') ? $('#responsableDesc').value : '').replace(/\s+/g, ' ').trim();
    responsableTecleado = resp;
    const btn = $('[data-vendedor="desbloquear"]'); btn.disabled = true; btn.textContent = 'Verificando…';
    let v = await VJ.identificarVendedor(clave, vendedores);
    if (!v && await VJ.esClavePanel(clave)) {
      // Clave de los paneles: el descuento queda a nombre del responsable escrito
      if (!resp) { btn.disabled = false; btn.textContent = 'Desbloquear'; $('#errorClave').textContent = 'Escribe el nombre del responsable del descuento.'; $('#responsableDesc').focus(); return; }
      const registrado = vendedores.find(x => VJ.normTexto(x.nombre) === VJ.normTexto(resp));
      v = registrado ? { ...registrado, maxDescuento: Math.max(registrado.maxDescuento, TIENDA.topeClavePanel) } : { id: 'resp-' + VJ.normTexto(resp).toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 30), nombre: resp.slice(0, 60), maxDescuento: TIENDA.topeClavePanel, panel: true };
    }
    if (!v) {
      intentosFallidos++;
      if (intentosFallidos >= 5) { intentosFallidos = 0; bloqueoHasta = Date.now() + 30000; setTimeout(() => { if ($('#hojaCarrito').classList.contains('abierta')) renderCarrito(); }, 30100); }
      renderCarrito();
      if (Date.now() >= bloqueoHasta) { $('#errorClave').textContent = 'Clave incorrecta.'; const i = $('#claveVendedor'); i && i.focus(); }
      return;
    }
    intentosFallidos = 0; vendedorDesbloqueado = v;
    if (pedido.vendedor && pedido.vendedor.id !== v.id && Object.values(pedido.items).some(it => it.dvActivo)) {
      pedido.vendedor = { id: v.id, nombre: v.nombre }; guardarPedido();
      aviso(`Los descuentos ahora quedan autorizados por ${v.nombre}.`);
    } else aviso(`Hola, ${v.nombre}. Ya puedes aplicar descuentos.`);
    renderCarrito();
  }
  function pedirDesbloqueo() {
    aviso('Para aplicar el descuento, escribe el responsable y la clave, y pulsa “Desbloquear”.', 3500);
    const caja = $('#cajaVendedor'); if (!caja) return;
    const plegable = caja.closest('details'); if (plegable) plegable.open = true;
    caja.scrollIntoView({ behavior: reducirMov.matches ? 'auto' : 'smooth', block: 'center' });
    caja.classList.remove('llamar'); void caja.offsetWidth; caja.classList.add('llamar');
    const i = $('#responsableDesc'); const k = $('#claveVendedor');
    (i && !i.value ? i : k) && (i && !i.value ? i : k).focus({ preventScroll: true });
  }
  function atribuirVendedor() {
    const hay = Object.values(pedido.items).some(it => it.dvActivo && it.dv > 0);
    if (hay && vendedorDesbloqueado) pedido.vendedor = { id: vendedorDesbloqueado.id, nombre: vendedorDesbloqueado.nombre };
    if (pedido.descPedido > 0 && vendedorDesbloqueado) pedido.vendedor = { id: vendedorDesbloqueado.id, nombre: vendedorDesbloqueado.nombre };
    if (!Object.values(pedido.items).some(it => it.dvActivo) && !(pedido.descPedido > 0)) pedido.vendedor = null;
  }
  function textoPedido() {
    const sn = snapshotPedido(), t = sn.totales, c = sn.cliente || {};
    const l = [`*${sn.numero ? 'Prepedido ' + sn.numero : 'Borrador de pedido'} ${TIENDA.nombre}*`, sn.registrado_en ? fechaLarga(sn.registrado_en) : new Date().toLocaleString('es-VE'), ''];
    if (sn.version) l.push('Comprobante de la revisión ' + sn.version);
    l.push(AVISO_DOCUMENTO);
    if (c.documento) l.push('Documento: ' + c.documento);
    if (sn.asignacion) l.push('Vendedor de la factura: ' + sn.asignacion.asesor, 'Zona: ' + (sn.asignacion.zona || 'Pendiente del maestro'));
    if (VJ.textoSector(sn.asignacion?.sector)) l.push('Sector: ' + VJ.textoSector(sn.asignacion.sector));
    if (c.nombre) l.push('Cliente: ' + c.nombre);
    if (c.telefono) l.push('Teléfono: ' + c.telefono);
    if (c.direccion) l.push('Dirección: ' + c.direccion);
    const nota = Visitas.notaPedido(sn);
    if (nota) l.push('', '*Nota del pedido*', nota);
    if (nota || c.nombre || c.telefono || c.direccion) l.push('');
    for (const x of sn.lineas) l.push(`• ${x.q} × ${x.producto}${x.unidad ? ' (' + VJ.nombreUnidad(x.unidad) + ')' : ''}${x.codigo ? ' [' + x.codigo + ']' : ''} — ${dinero(x.precioFinal)}${x.dv ? ` (vendedor -${x.dv}%)` : ''} = ${dinero(x.totalLinea)}`);
    l.push('');
    if (t.ahorro > 0) l.push('Ahorro por promociones: ' + dinero(t.ahorro));
    if (t.vendedor > 0) l.push(`Descuento por producto: ${dinero(t.vendedor)}${sn.vendedor ? ' · responsable ' + sn.vendedor.nombre : ''}`);
    if (t.pedido > 0) l.push(`Descuento sobre el pedido (${t.pedidoPct}%): ${dinero(t.pedido)}`);
    if (t.descTotal > 0) l.push(`Descuento total del pedido: ${dinero(t.descTotal)} (${t.descTotalPct}%)`);
    l.push('*Total: ' + dinero(t.final) + '*');
    if (sn.tasa) l.push(`Total en bolívares: ${bsDe(t.final, sn)} (tasa BCV ${VJ.dineroBs(sn.tasa.tasa)}${sn.tasa.fecha ? ' del ' + sn.tasa.fecha.split('-').reverse().join('/') : ''}; referencial)`);
    if (sn.numero && sn.vendedor) l.push(`Descuento autorizado por ${sn.vendedor ? sn.vendedor.nombre : '—'}`);
    return l.join('\n');
  }
  let cargaCaptura;
  function cargarCaptura() {
    if (!cargaCaptura) cargaCaptura = new Promise((ok, error) => {
      const script = document.createElement('script');
      script.src = 'html2canvas.min.js';
      script.onload = () => ok(window.html2canvas);
      script.onerror = () => { cargaCaptura = null; script.remove(); error(new Error('No se pudo cargar el generador de imágenes.')); };
      document.head.append(script);
    });
    return cargaCaptura;
  }
  async function descargarPedido(btn) {
    const sn = snapshotPedido(), t = sn.totales, c = sn.cliente || {};
    const cap = $('#pedidoCaptura');
    cap.innerHTML = `<div class="cab"><img src="logo.png" alt=""><div><h2>${sn.numero ? 'Prepedido' : 'Borrador de prepedido'}</h2><div style="color:var(--gris);font-size:13px">${esc(sn.numero || TIENDA.nombre)} · ${esc(sn.registrado_en ? fechaLarga(sn.registrado_en) : fechaLarga(new Date().toISOString()))}</div></div></div>
      ${sn.version ? `<p>Comprobante de la revisión ${Number(sn.version)}</p>` : ''}
      <div class="ficha-comprobante">
        ${c.nombre ? `<div><strong>Cliente:</strong> ${esc(c.nombre)}</div>` : ''}
        ${c.documento ? `<div><strong>Documento:</strong> ${esc(c.documento)}</div>` : ''}
        ${sn.asignacion ? `<div><strong>Vendedor de la factura:</strong> ${esc(sn.asignacion.asesor)}</div><div><strong>Zona:</strong> ${esc(sn.asignacion.zona || 'Pendiente del maestro')}</div>` : ''}
        ${VJ.textoSector(sn.asignacion?.sector) ? `<div><strong>Sector:</strong> ${esc(VJ.textoSector(sn.asignacion.sector))}</div>` : ''}
        ${c.telefono ? `<div><strong>Teléfono:</strong> ${esc(c.telefono)}</div>` : ''}
        ${c.direccion ? `<div><strong>Dirección:</strong> ${esc(c.direccion)}</div>` : ''}
      </div>
      ${notaPedidoHTML(sn)}
      <table><thead><tr><th>Producto</th><th class="num">Cant.</th><th class="num">Precio</th><th class="num">Total</th></tr></thead><tbody>
      ${sn.lineas.map(x => `<tr><td>${esc(x.producto)}<div style="color:var(--gris);font-size:11.5px">${esc(x.marca)}${x.unidad ? ' · ' + esc(VJ.nombreUnidad(x.unidad)) : ''}${x.codigo ? ' · Cód. ' + esc(x.codigo) : ''}${x.descCatalogo ? ' · -' + x.descCatalogo + '%' : ''}${x.dv ? ' · vendedor -' + x.dv + '%' : ''}</div></td><td class="num">${x.q}</td><td class="num">${dinero(x.precioFinal)}</td><td class="num">${dinero(x.totalLinea)}</td></tr>`).join('')}
      </tbody></table>
      <div style="display:flex;justify-content:space-between;margin-top:12px;font-size:14px"><span>Artículos: ${t.unidades}</span>${t.ahorro > 0 ? `<span style="color:var(--rojo-700)">Ahorro: ${dinero(t.ahorro)}</span>` : ''}</div>
      ${t.vendedor > 0 ? `<div style="display:flex;justify-content:space-between;margin-top:6px;font-size:14px;color:var(--rojo-700)"><span>Descuento por producto${sn.vendedor ? ' · responsable ' + esc(sn.vendedor.nombre) : ''}</span><span>-${dinero(t.vendedor)}</span></div>` : ''}
      ${t.pedido > 0 ? `<div style="display:flex;justify-content:space-between;margin-top:6px;font-size:14px;color:var(--rojo-700)"><span>Descuento sobre el pedido (${t.pedidoPct}%)</span><span>-${dinero(t.pedido)}</span></div>` : ''}
      ${t.descTotal > 0 ? `<div style="display:flex;justify-content:space-between;margin-top:6px;font-size:14px;font-weight:700"><span>Descuento total del pedido (${t.descTotalPct}%)</span><span>-${dinero(t.descTotal)}</span></div>` : ''}
      <div style="display:flex;justify-content:space-between;margin-top:8px;border-top:2px solid var(--linea);padding-top:10px"><strong style="font-size:18px">Total</strong><span class="tot">${dinero(t.final)}</span></div>
      ${sn.tasa ? `<div style="display:flex;justify-content:space-between;margin-top:6px;font-size:14px"><span>Total en bolívares · tasa BCV ${VJ.dineroBs(sn.tasa.tasa)}${sn.tasa.fecha ? ' del ' + esc(sn.tasa.fecha.split('-').reverse().join('/')) : ''}</span><strong>${bsDe(t.final, sn)}</strong></div>` : ''}
      ${sn.numero && sn.vendedor ? `<div style="margin-top:10px;font-size:12.5px"><strong>Descuento autorizado por:</strong> ${esc(sn.vendedor ? sn.vendedor.nombre : '—')}</div>` : ''}
      <p class="nota-comprobante">${esc(AVISO_DOCUMENTO)}</p><div style="margin-top:14px;font-size:11px;color:var(--gris)">Solicitud de pedido sujeta a confirmación de disponibilidad y precio. ${esc((window.VJ_LEGAL && VJ_LEGAL.empresa.razon) || '')} · RIF ${esc((window.VJ_LEGAL && VJ_LEGAL.empresa.rif) || '')}</div>`;
    btn.disabled = true; const txt = btn.textContent; btn.textContent = 'Generando…';
    try {
      const capturar = await cargarCaptura();
      const canvas = await capturar(cap, { backgroundColor: '#ffffff', scale: 2, useCORS: true });
      const a = document.createElement('a');
      a.download = `pedido-${TIENDA.nombre.toLowerCase()}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.png`;
      a.href = canvas.toDataURL('image/png'); a.click();
      aviso('Pedido descargado como imagen.');
    } catch (e) { aviso('No se pudo generar la imagen: ' + e.message); }
    finally { btn.disabled = false; btn.textContent = txt; }
  }

  /* ---------- Hojas (modales) ---------- */
  let ultimoFoco = null;
  function abrirHoja(sel) {
    document.querySelectorAll('.hoja.abierta').forEach(h => h.classList.remove('abierta'));
    const h = $(sel);
    ultimoFoco = document.activeElement;
    if (sel === '#hojaCarrito') {
      for (const zona of h.querySelectorAll('.cuerpo-prepedido, #contenidoCarrito, #pieCarrito')) zona.scrollTop = 0;
    }
    h.classList.add('abierta'); $('#velo').classList.add('abierto');
    document.body.style.overflow = 'hidden';
    h.querySelector('.btn-cerrar')?.focus({ preventScroll: true });
  }
  function cerrarHojas() {
    const detalleAbierto = $('#hojaDetalle').classList.contains('abierta');
    if ($('#hojaCarrito').classList.contains('abierta')) avisosPedido = [];
    document.querySelectorAll('.hoja.abierta').forEach(h => h.classList.remove('abierta'));
    $('#velo').classList.remove('abierto');
    document.body.style.overflow = '';
    if (detalleAbierto) { const u = new URL(location.href); u.searchParams.delete('p'); history.replaceState(null, '', u); }
    if (ultimoFoco && ultimoFoco.focus) ultimoFoco.focus({ preventScroll: true });
  }

  let tAviso;
  function aviso(t) { const a = $('#avisoFlotante'); a.textContent = t; a.classList.add('visible'); clearTimeout(tAviso); tAviso = setTimeout(() => a.classList.remove('visible'), 2600); }

  /* ---------- Eventos ---------- */
  function cantidadDe(contenedor) {
    const inp = contenedor.querySelector('.cantidad input');
    return { inp, val: Math.max(1, parseInt(inp && inp.value, 10) || 1) };
  }
  function eventos() {
    // Búsqueda
    const buscar = $('#buscar');
    if (buscar.value && buscar.value.trim() !== estado.q) {
      estado.q = buscar.value.trim(); estado.pag = 1;
    } else buscar.value = estado.q;
    const alBuscar = VJ.debounce(() => {
      const q = buscar.value.trim();
      if (q !== estado.q) aplicar({ q });
    }, 100);
    buscar.addEventListener('input', alBuscar);
    $('#formBuscar').addEventListener('submit', e => { e.preventDefault(); aplicar({ q: buscar.value.trim() }, { scroll: true }); buscar.blur(); });
    $('#buscarCategoria').addEventListener('change', e => aplicar({ cat: e.target.value, ofertas: false, promo: '' }));
    $('#orden').value = estado.orden;
    $('#orden').addEventListener('change', e => aplicar({ orden: e.target.value }));

    // Delegación global de clics
    document.addEventListener('click', e => {
      const t = e.target;
      if (t.closest('[data-recargar]')) { location.reload(); return; }
      if (t.matches('[data-desc-pedido][readonly]') && !pedido.registro) { pedirDesbloqueo(); return; }
      const ve = t.closest('[data-vendedor]');
      if (ve) { const a = ve.dataset.vendedor; if (a === 'desbloquear') desbloquearVendedor(); else if (a === 'registrar') registrarPrepedido(); else { vendedorDesbloqueado = null; renderCarrito(); aviso('Descuentos de vendedor bloqueados.'); } return; }
      if (t.closest('[data-esp-agregar]')) { const id = Number(t.closest('[data-id]').dataset.id); if (agregar(id, 1)) aviso('Agregado a tu pedido.'); return; }
      const ir = t.closest('[data-esp-ir]'); if (ir) { irEsp(Number(ir.dataset.espIr), true); return; }
      const chip = t.closest('.subnav .chip');
      if (chip) {
        if (chip.dataset.ofertas) aplicar({ ofertas: !estado.ofertas, cat: '', promo: '' }, { scroll: true });
        else aplicar({ cat: chip.dataset.cat, ofertas: false, promo: '' }, { scroll: !!chip.dataset.cat });
        return;
      }
      const ban = t.closest('[data-promo]');
      if (ban) { aplicar({ promo: ban.dataset.promo, cat: '', ofertas: false, q: '' }, { scroll: true, push: true }); $('#buscar').value = ''; return; }
      if (t.closest('#verOfertas')) { aplicar({ ofertas: true, cat: '', promo: '' }, { scroll: true }); return; }
      if (t.closest('[data-limpiar]')) { estado.marcas = new Set(); $('#buscar').value = ''; aplicar({ q: '', cat: '', min: '', max: '', desc: 0, disp: false, promo: '', ofertas: false }, { scroll: true }); return; }
      const quitar = t.closest('[data-quitar]');
      if (quitar) {
        const k = quitar.dataset.quitar;
        if (k.startsWith('marca:')) { estado.marcas.delete(k.slice(6)); aplicar({}); }
        else if (k === 'q') { $('#buscar').value = ''; aplicar({ q: '' }); }
        else if (k === 'precio') aplicar({ min: '', max: '' });
        else aplicar({ [k]: k === 'desc' ? 0 : (k === 'disp' || k === 'ofertas' ? false : '') });
        return;
      }
      const pag = t.closest('[data-pag]');
      if (pag && !pag.disabled) { aplicar({ pag: Number(pag.dataset.pag) }, { scroll: true }); return; }
      if (t.closest('[data-cerrar]') || t.id === 'velo') { cerrarHojas(); return; }
      const foto = t.closest('[data-foto]');
      if (foto) {
        const cont = foto.closest('.detalle'); const p = porId.get(Number(cont.dataset.id));
        $('#fotoGrande').innerHTML = imagenHTML(p, foto.dataset.foto, p.producto, true);
        cont.querySelectorAll('[data-foto]').forEach(b => b.setAttribute('aria-current', b === foto));
        return;
      }

      // Acciones en tarjetas (siempre por data-id del contenedor)
      const acc = t.closest('[data-accion]');
      if (acc) {
        const cont = acc.closest('[data-id]'); if (!cont) return;
        const id = Number(cont.dataset.id);
        const p = porId.get(id); if (!p) return;
        const a = acc.dataset.accion;
        if (a === 'ver') { abrirDetalle(id); return; }
        const { inp, val } = cantidadDe(cont);
        if (a === 'mas') inp.value = Math.min(Math.max(1, p.stock), val + 1);
        if (a === 'menos') inp.value = Math.max(1, val - 1);
        if (a === 'agregar' && agregar(id, val)) {
          acc.classList.add('listo'); acc.textContent = '✓ Agregado';
          inp.value = 1;
          setTimeout(() => { acc.classList.remove('listo'); acc.textContent = cont.closest('.detalle') ? 'Agregar al pedido' : 'Agregar'; }, 1300);
        }
        return;
      }

      // Líneas del pedido
      const lin = t.closest('[data-linea]');
      if (lin && lin.dataset.linea !== 'valor') {
        const id = Number(lin.closest('[data-id]').dataset.id);
        const it = pedido.items[id]; if (!it) return;
        if (lin.dataset.linea === 'dv' && !vendedorDesbloqueado && !pedido.registro) { pedirDesbloqueo(); return; }
        if (lin.dataset.linea === 'mas') cambiarCantidad(id, it.q + 1);
        if (lin.dataset.linea === 'menos') cambiarCantidad(id, it.q - 1);
        if (lin.dataset.linea === 'quitar') cambiarCantidad(id, 0);
        return;
      }
      const ped = t.closest('[data-pedido]');
      if (ped) {
        const a = ped.dataset.pedido;
        if (a === 'reenviar') recuperarAnterior(pedido.registro || anteriores[0]);
        if (a === 'nuevo' && confirm('¿Empezar un pedido nuevo? El prepedido registrado ya no se mostrará aquí (queda en el registro central).')) { pedido = { items: {}, cliente: {}, vendedor: null, registro: null, descPedido: 0 }; limpiarRif(); envioAnterior = false; avisosPedido = []; guardarPedido(); actualizarContador(); renderCarrito(); renderListado(); }
        if (a === 'vaciar' && confirm('¿Vaciar todo el pedido?')) { limpiarRif(); envioAnterior = false; pedido.items = {}; pedido.intento = null; pedido.anterior = null; pedido.descPedido = 0; pedido.vendedor = null; vendedorDesbloqueado = null; avisosPedido = []; guardarPedido(); actualizarContador(); renderCarrito(); renderListado(); }
        if (a === 'copiar') navigator.clipboard?.writeText(textoPedido()).then(() => aviso('Pedido copiado. Pégalo en tu chat.'), () => aviso('No se pudo copiar.'));
        if (a === 'imagen') descargarPedido(ped);
        if (a === 'whatsapp') window.open(`https://wa.me/${TIENDA.whatsapp}?text=${encodeURIComponent(textoPedido())}`, '_blank', 'noopener');
      }
    });

    // Imágenes rotas → marcador
    document.addEventListener('error', e => {
      const img = e.target;
      if (img.tagName === 'IMG' && img.dataset.fallback) {
        const p = porId.get(Number(img.dataset.fallback));
        if (p) img.outerHTML = marcadorSVG(p);
      }
    }, true);

    // Cambios en filtros y cantidades
    document.addEventListener('change', e => {
      const t = e.target;
      if (t.name === 'f-cat') aplicar({ cat: t.value, ofertas: false });
      else if (t.name === 'f-desc') aplicar({ desc: Number(t.value) });
      else if (t.matches('[data-f-marca]')) { t.checked ? estado.marcas.add(t.value) : estado.marcas.delete(t.value); aplicar({}); }
      else if (t.matches('[data-f-disp]')) aplicar({ disp: t.checked });
      else if (t.matches('[data-f-min]') || t.matches('[data-f-max]')) {
        const v = VJ.parseNumero(t.value);
        aplicar({ [t.matches('[data-f-min]') ? 'min' : 'max']: isNaN(v) ? '' : String(v) });
      }
      else if (t.matches('[data-linea="dv-check"]')) {
        const id = Number(t.closest('[data-id]').dataset.id), it = pedido.items[id];
        if (!it || pedido.registro) { t.checked = !!(it && it.dvActivo); return; }
        if (!vendedorDesbloqueado) { t.checked = !!it.dvActivo; pedirDesbloqueo(); return; }
        it.dvActivo = t.checked; if (!t.checked) it.dv = 0;
        atribuirVendedor(); guardarPedido(); renderCarrito();
        if (t.checked) { const i = document.querySelector(`.linea-pedido[data-id="${id}"] [data-linea="dv"]`); i && i.focus(); }
      }
      else if (t.matches('[data-linea="dv"]')) {
        const id = Number(t.closest('[data-id]').dataset.id), it = pedido.items[id], v = vendedorDesbloqueado;
        if (!it || pedido.registro) return;
        if (!v) { t.value = it.dvActivo && it.dv ? it.dv : ''; pedirDesbloqueo(); return; }
        let n = t.value.trim() === '' ? 0 : VJ.parsePorcentaje(t.value);
        if (isNaN(n) || n < 0) { aviso('Escribe un porcentaje válido.'); n = it.dv || 0; }
        if (n > v.maxDescuento) { aviso(`Tu tope es ${v.maxDescuento}%. Se ajustó.`); n = v.maxDescuento; }
        it.dv = VJ.limitarDescuento(n); it.dvActivo = it.dv > 0 || it.dvActivo;
        atribuirVendedor(); guardarPedido(); renderCarrito();
      }
      else if (t.matches('[data-desc-pedido]')) {
        const v = vendedorDesbloqueado;
        if (pedido.registro) return;
        if (!v) { t.value = pedido.descPedido > 0 ? pedido.descPedido : ''; pedirDesbloqueo(); return; }
        let n = t.value.trim() === '' ? 0 : VJ.parsePorcentaje(t.value);
        if (isNaN(n) || n < 0) { aviso('Escribe un porcentaje válido.'); n = pedido.descPedido || 0; }
        if (n > v.maxDescuento) { aviso(`El tope es ${v.maxDescuento}%. Se ajustó.`); n = v.maxDescuento; }
        pedido.descPedido = VJ.limitarDescuento(n);
        atribuirVendedor(); guardarPedido(); renderCarrito();
      }
      else if (t.matches('[data-linea="valor"]')) cambiarCantidad(Number(t.closest('[data-id]').dataset.id), parseInt(t.value, 10) || 0);
      else if (t.matches('.cantidad input')) {
        const cont = t.closest('[data-id]'); const p = cont && porId.get(Number(cont.dataset.id));
        if (p) t.value = Math.min(Math.max(1, p.stock), Math.max(1, parseInt(t.value, 10) || 1));
      }
    });
    document.addEventListener('input', e => {
      const t = e.target;
      if (t.matches('[data-buscar-marca]')) {
        const q = VJ.normTexto(t.value);
        t.parentElement.querySelectorAll('[data-marca-nombre]').forEach(l => { l.hidden = q && !l.dataset.marcaNombre.includes(q); });
      }
      if (t.matches('[data-cliente]') && !pedido.registro) {
        const previo = rifActual();
        pedido.cliente[t.dataset.cliente] = t.value;
        if (!envioAnterior && previo === rifActual()) return;
        perfilActivo = null; limpiarRif(true); pedido.intento = null;
        t.classList.remove('requerido');
        if ($('#perfilMaestro')) $('#perfilMaestro').textContent = '';
        guardarPedido();
        if (envioAnterior) consultarPerfilAlEscribir(); else { habilitarEnvioRif(); programarConsultaRif(e.inputType === 'insertFromPaste' || e.inputType === 'insertReplacementText'); }
      }
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !envioAnterior && e.target.matches('[data-cliente="documento"]')) {
        e.preventDefault(); buscarPorRif(); return;
      }
      if (e.key === 'Enter' && e.target.id === 'responsableDesc') { e.preventDefault(); const k = $('#claveVendedor'); k && k.focus(); return; }
      if (e.key === 'Enter' && e.target.id === 'claveVendedor') { e.preventDefault(); desbloquearVendedor(); return; }
      if (e.key === 'Enter' && e.target.matches('[data-linea="dv"], [data-desc-pedido]')) { e.target.blur(); return; }
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) cerrarHojas();
      if (e.key === 'Enter' && e.target.matches('[data-f-min],[data-f-max]')) e.target.blur();
    });

    // Paso al panel administrativo: pide la clave de acceso
    let fallosAdmin = 0, esperaAdmin = 0;
    function abrirAccesoAdmin() {
      const d = document.createElement('dialog'); d.className = 'consent acceso-admin';
      d.innerHTML = `<form method="dialog" novalidate>
        <h2>Panel administrativo</h2>
        <p>Escribe la clave de acceso para entrar al panel administrativo.</p>
        <label class="sr-only" for="claveAcceso">Clave de acceso</label>
        <input type="password" id="claveAcceso" class="campo-clave" placeholder="Clave de acceso" autocomplete="off" autocapitalize="characters">
        <div class="falta" id="errorAcceso" aria-live="polite"></div>
        <div class="acciones-dlg"><button class="btn" value="no" formnovalidate>Cancelar</button><button class="btn btn-primario" value="si" id="entrarAdmin">Entrar</button></div></form>`;
      document.body.appendChild(d);
      d.addEventListener('close', () => d.remove());
      d.querySelector('form').addEventListener('submit', async e => {
        if (e.submitter && e.submitter.value === 'no') return;
        e.preventDefault();
        const err = d.querySelector('#errorAcceso'), inp = d.querySelector('#claveAcceso');
        if (Date.now() < esperaAdmin) { err.textContent = `Demasiados intentos. Espera ${Math.ceil((esperaAdmin - Date.now()) / 1000)} segundos.`; return; }
        const k = inp.value.toUpperCase().replace(/\s+/g, '');
        if (await VJ.esClaveAcceso(k)) {
          try { sessionStorage.setItem('vj_paso_admin', '1'); sessionStorage.setItem('vj_admin_k', k); } catch (x) {}
          d.querySelector('#entrarAdmin').textContent = 'Entrando…';
          location.href = 'admin.html';
        } else {
          if (++fallosAdmin >= 5) { fallosAdmin = 0; esperaAdmin = Date.now() + 30000; }
          err.textContent = 'Clave incorrecta.'; inp.select();
          d.querySelector('form').classList.remove('sacude'); void d.offsetWidth; d.querySelector('form').classList.add('sacude');
        }
      });
      d.showModal(); d.querySelector('#claveAcceso').focus();
    }
    $('#abrirAdmin').addEventListener('click', abrirAccesoAdmin);
    if (new URLSearchParams(location.search).get('admin') === '1') {
      const u = new URL(location.href); u.searchParams.delete('admin'); history.replaceState(null, '', u);
      const abrir = () => setTimeout(abrirAccesoAdmin, 150);
      if (window.VJ_CONSENTIMIENTO && !VJ_CONSENTIMIENTO.vigente()) document.addEventListener('vj:consentimiento', abrir, { once: true }); else abrir();
    }
    $('#irAlResumen').addEventListener('click', () => {
      const pie = $('#pieCarrito');
      pie.focus({ preventScroll: true });
      pie.scrollIntoView({ block: 'start' });
    });
    $('#abrirCarrito').addEventListener('click', () => { reconciliarPedido(); renderCarrito(); abrirHoja('#hojaCarrito'); });
    $('#abrirFiltros').addEventListener('click', () => {
      if (!mqEscritorio.matches) { renderFiltros(); abrirHoja('#hojaFiltros'); return; }
      filtrosOcultos = !filtrosOcultos;
      configurarFiltros();
      renderFiltros();
      try { local.setItem(claveFiltros, filtrosOcultos ? '1' : '0'); } catch { /* Sin almacenamiento. */ }
    });

    // Banner de descuentos especiales
    $('#espBarra').addEventListener('animationend', () => { if (!espPausado && !reducirMov.matches) irEsp(espIdx + 1); });
    $('#espPrev').addEventListener('click', () => irEsp(espIdx - 1, true));
    $('#espNext').addEventListener('click', () => irEsp(espIdx + 1, true));
    $('#espPausa').addEventListener('click', () => { espPausado = !espPausado; estadoPausaEsp(); });
    const secEsp = $('#seccionEspeciales');
    secEsp.addEventListener('mouseenter', () => { espEnPausa = true; estadoPausaEsp(); });
    secEsp.addEventListener('mouseleave', () => { espEnPausa = secEsp.contains(document.activeElement); estadoPausaEsp(); });
    secEsp.addEventListener('focusin', () => { espEnPausa = true; estadoPausaEsp(); });
    secEsp.addEventListener('focusout', e => { if (!secEsp.contains(e.relatedTarget)) { espEnPausa = secEsp.matches(':hover'); estadoPausaEsp(); } });
    document.addEventListener('visibilitychange', estadoPausaEsp);

    // Carrusel
    const pista = $('#pistaPromos');
    $('#promoPrev').addEventListener('click', () => { usuarioTocoPromo = true; detenerAuto(); irPromo(indicePromo - 1); });
    $('#promoNext').addEventListener('click', () => { usuarioTocoPromo = true; detenerAuto(); irPromo(indicePromo + 1); });
    $('#puntosPromos').addEventListener('click', e => { const b = e.target.closest('[data-ir]'); if (b) { usuarioTocoPromo = true; detenerAuto(); irPromo(Number(b.dataset.ir)); } });
    pista.addEventListener('pointerdown', () => { usuarioTocoPromo = true; detenerAuto(); });
    pista.addEventListener('scroll', VJ.debounce(() => {
      indicePromo = Math.round(pista.scrollLeft / Math.max(1, pista.clientWidth));
      document.querySelectorAll('#puntosPromos button').forEach((b, i) => b.setAttribute('aria-current', i === indicePromo));
    }, 60), { passive: true });
    $('#seccionPromos').addEventListener('mouseenter', detenerAuto);
    $('#seccionPromos').addEventListener('mouseleave', iniciarAuto);

    mqEscritorio.addEventListener('change', () => {
      if (mqEscritorio.matches && $('#hojaFiltros').classList.contains('abierta')) cerrarHojas();
      configurarFiltros();
      if (mqEscritorio.matches) renderFiltros();
    });
    mqMovil.addEventListener('change', () => renderPaginacion(Math.ceil(resultados.length / POR_PAGINA)));
    window.addEventListener('resize', VJ.debounce(() => irPromo(indicePromo, false), 150));
    window.addEventListener('popstate', () => { leerURL(); $('#buscar').value = estado.q; $('#orden').value = estado.orden; render(); });
    window.addEventListener('storage', async e => {
      if (e.key !== 'vj_pedido_revision' || registrando) return;
      try {
        const d = await PVLocal.leer('carrito');
        pedido = d ? { ...d, cliente: identificacionCliente(d.cliente) } : {items:{},cliente:{}};
        perfilActivo = null; limpiarRif(); envioAnterior = false;
        actualizarContador(); if ($('#hojaCarrito').classList.contains('abierta')) renderCarrito();
      } catch (error) { /* Se conserva la copia en memoria. */ }
    });
  }

  // Si el orden y la disponibilidad no cambian, conservar fotos, foco y filtros.
  function actualizarCantidadesVisibles() {
    for (const fila of document.querySelectorAll('.tarjeta[data-id], .detalle[data-id]')) {
      const p = porId.get(Number(fila.dataset.id)), campo = fila.querySelector('.cantidad input');
      if (!campo || !p) continue;
      if (fila.classList.contains('detalle')) {
        const st = VJ.estadoStock(p.stock), etiqueta = fila.querySelector('.stock');
        etiqueta.className = 'stock ' + st.clase;
        etiqueta.textContent = st.texto + ' · Existencias: ' + p.stock.toLocaleString('es-VE');
      }
      campo.max = p.stock;
      if (Number(campo.value) > p.stock) campo.value = p.stock;
    }
  }

  // La disponibilidad puede cambiar mientras se escribe.
  // No navegar, cerrar la ficha ni restablecer las cantidades seleccionadas.
  function actualizarDisponibilidad() {
    const cantidades = new Map();
    const selector = '#grid .cantidad input, #filaOfertas .cantidad input, #contenidoDetalle .cantidad input';
    const clave = campo => campo.closest('[id]').id + ':' + campo.closest('[data-id]').dataset.id;
    for (const campo of document.querySelectorAll(selector)) cantidades.set(clave(campo), campo.value);
    const activo = document.activeElement.matches(selector) ? clave(document.activeElement) : null;
    renderEspeciales();
    renderOfertas();
    if (estado.disp && (mqEscritorio.matches || $('#hojaFiltros').classList.contains('abierta'))) renderFiltros();
    renderListado();
    const detalle = $('#hojaDetalle.abierta .detalle');
    if (detalle) pintarDetalle(porId.get(Number(detalle.dataset.id)));
    for (const campo of document.querySelectorAll(selector)) {
      const id = clave(campo);
      if (cantidades.has(id)) campo.value = Math.max(1, Math.min(Number(campo.max), Number(cantidades.get(id)) || 1));
      if (id === activo) campo.focus({ preventScroll: true });
    }
  }

  /* ---------- Inicio ---------- */
  (async function iniciar() {
    $('#nombreTienda').textContent = $('#pieNombre').textContent = TIENDA.nombre;
    $('#sloganTienda').textContent = $('#pieSlogan').textContent = TIENDA.slogan;
    configurarFiltros();
    $('#grid').innerHTML = esqueleto(12);
    const abrirP = leerURL();
    const formulario = $('#formBuscar');
    const esperarCatalogo = e => e.preventDefault();
    formulario.addEventListener('submit', esperarCatalogo);
    if (!$('#buscar').value) $('#buscar').value = estado.q;
    // La primera pantalla depende del catálogo publicado. La actualización remota
    // corre en paralelo y se aplica antes de permitir el envío de un pedido.
    stockPendiente = !!VJ.urlConector();
    const stockRemoto = stockPendiente
      ? VJ.conector('pv.stock', {}, 12000).then(r => r.stock).catch(() => null) : null;
    $('#abrirCarrito').disabled = true;
    const borrador = cargarPedido();
    try {
      await Promise.all([borrador, cargarDatos()]);
    } catch (e) {
      formulario.removeEventListener('submit', esperarCatalogo);
      eventos();
      console.error(e);
      $('#grid').innerHTML = `<div class="vacio" style="grid-column:1/-1"><h3>No se pudo cargar el catálogo</h3><p>Revisa tu conexión y recarga la página. Si el problema continúa, verifica que el archivo ${esc(TIENDA.archivoProductos)} exista en el repositorio.</p><button class="btn btn-azul" data-recargar>Recargar</button></div>`;
      $('#totalResultados').textContent = 'Sin datos';
      return;
    }
    formulario.removeEventListener('submit', esperarCatalogo);
    eventos();
    $('#abrirCarrito').disabled = false;
    reconciliarPedido();
    if (stockPendiente) {
      const indicador = $('#estadoStock');
      indicador.hidden = false;
      indicador.textContent = 'Actualizando existencias…';
      stockRemoto.then(mapa => {
        stockPendiente = false;
        indicador.hidden = !!mapa;
        indicador.textContent = mapa ? '' : 'Stock del catálogo. Se verificará al enviar.';
        const { cambios, cambiaDisponibilidad } = aplicarStockEnVivo(mapa);
        const afectaPedido = !pedido.registro && Object.entries(pedido.items).some(([id, it]) =>
          cambios.has(Number(id)) || it.q > porId.get(Number(id))?.stock);
        if (afectaPedido) {
          reconciliarPedido();
          actualizarContador();
          if ($('#hojaCarrito').classList.contains('abierta')) renderCarrito(true);
        }
        if (cambios.size || afectaPedido) {
          if (cambiaDisponibilidad || estado.orden === 'stock-desc') actualizarDisponibilidad();
          else actualizarCantidadesVisibles();
        }
        habilitarEnvioRif();
      });
    }

    // Si el panel aún no publicó la tasa de hoy, se consulta la oficial en vivo
    if (!tasa || VJ.diasDesde(tasa.fecha) > 0) VJ.consultarTasaEnVivo().then(x => {
      if (!x || (tasa && x.fecha && tasa.fecha && x.fecha <= tasa.fecha)) return;
      tasa = VJ.normalizarTasa({ tasa: x.tasa, fecha: x.fecha || VJ.hoyISO(), fuente: x.fuente });
      mostrarTasa();
      // Conservar cantidades, foco, galería y desplazamiento al cambiar solo la tasa.
      for (const nodo of document.querySelectorAll('[data-importe-bs]')) {
        const pr = precios.get(Number(nodo.closest('[data-id]').dataset.id));
        if (!pr) continue;
        nodo.textContent = enBs(pr.final);
        nodo.closest('.bs').hidden = false;
      }
      const fecha = $('[data-fecha-bcv]');
      if (fecha) fecha.textContent = fechaTasa();
      if (!registrando && !pedido.registro && $('#hojaCarrito').classList.contains('abierta')) renderCarrito(true);
    });
    render();
    actualizarContador();
    if (abrirP && porId.has(abrirP)) abrirDetalle(abrirP);
  })();
})();
