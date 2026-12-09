(() => {
  'use strict';
  const $ = (id) => document.getElementById(id),
    { esc, dinero } = VJ;
  const avisoDocumento = VJ.TIENDA.avisoDocumento;
  let token = '',
    admin = false,
    inventario = false,
    estadoFiltro = '',
    ordenes = [],
    offset = 0,
    consulta = 0,
    seleccion = null,
    productos = null;
  const mensaje = (t) => {
    $('mensajePV').textContent = t;
  };
  const api = (accion, datos = {}) => VJ.conector('pv.' + accion, { ...datos, token }, 65000);
  const fecha = (iso) =>
    new Date(iso).toLocaleString('es-VE', {
      timeZone: 'America/Caracas',
      dateStyle: 'short',
      timeStyle: 'short'
    });
  const datos = (o) => o.asignacion || {};
  const borradores = new Map();
  function salir() {
    consulta++;
    token = '';
    admin = false;
    inventario = false;
    borradores.clear();
    elegirEstado('');
    $('githubPV').value = '';
    ordenes = [];
    seleccion = null;
    offset = 0;
    $('trabajoPV').hidden = true;
    $('accesoPV').hidden = false;
    $('clavePV').value = '';
    for (const id of ['tablaPV', 'editorPV', 'detallePV', 'seleccionPV', 'cuentaPV', 'paginaPV', 'totalesPV'])
      $(id).replaceChildren();
    $('filtrosPV').reset();
    $('detallePV').hidden = true;
    mensaje('');
  }
  function panel(gestion) {
    if (gestion && !admin) return;
    $('gestionPV').hidden = !gestion;
    $('listadoPV').hidden = gestion;
    $('detallePV').hidden = true;
    $('verListado').setAttribute('aria-current', gestion ? 'false' : 'page');
    $('verGestion').setAttribute('aria-current', gestion ? 'page' : 'false');
    mensaje('');
    if (gestion) editor();
  }
  const estadoOrden = o => o.situacion === 'Anulada' ? 'anulada' :
    o.inventario?.revisado && o.inventario?.elaborado ? 'confirmado' : 'pendiente';
  const etiquetas = { anulada: 'Anulada', confirmado: 'Confirmado', pendiente: 'Por confirmar' };
  function elegirEstado(valor) {
    estadoFiltro = valor;
    $('estadosPV').querySelectorAll('[data-estado]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.estado === valor)));
  }
  function filaPedido(o, i) {
    const a = datos(o), estado = estadoOrden(o);
    const borrador = borradores.get(o.id);
    if (borrador && borrador.version !== o.version) borradores.delete(o.id);
    const control = borradores.get(o.id) || o.inventario || {};
    const numero = borradores.get(o.id)?.factura ?? o.numeroFactura ?? '';
    const editable = inventario && estado !== 'anulada';
    const factura = editable ? `<input data-factura maxlength="80" aria-label="Número de factura" value="${esc(numero)}">` : esc(o.numeroFactura || '—');
    const marca = (llave, etiqueta) => editable
      ? `<input type="checkbox" data-marca="${llave}" aria-label="${etiqueta} ${esc(o.numero)}" ${control[llave] ? 'checked' : ''}>`
      : control[llave] ? 'Sí' : '—';
    return `<tr data-orden="${i}"><td>${esc(fecha(o.registrado_en))}</td><td>${esc(o.numero)}</td><td>${factura}</td><td>${esc(o.cliente.nombre)}<br>${esc(a.documento || 'Sin vincular')}</td><td>${esc(a.asesor || 'Sin vincular')}<br>${esc(a.zona || '—')}</td><td>${esc(a.diaVisita || 'Sin asignar')}</td><td>${etiquetas[estado]}</td><td>${dinero(o.totales.final)}</td><td>${marca('revisado','Revisado')}</td><td>${marca('elaborado','Elaborado')}</td><td><button class="btn" data-detalle="${i}">Ver orden</button>${editable ? '<button class="btn btn-azul" data-guardar>Guardar</button>' : ''}</td></tr>`;
  }
  function tablaTotales(dias) {
    if (!dias.length) return '';
    return `<h3>Total por fecha del pedido</h3><div class="pv-tabla"><table><thead><tr><th>Fecha</th><th>Pedidos vigentes</th><th>Total USD</th></tr></thead><tbody>${dias.map(d => `<tr><td>${esc(d.dia)}</td><td>${d.cantidad}</td><td>${dinero(d.centavos / 100)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  // El conector 2.0 ya limita cada consulta al vendedor autenticado.
  // Durante la actualización, filtra todas sus páginas antes de calcular los totales.
  async function listarAnterior(primera, f, seq) {
    let lista = f.offset ? [] : primera.ordenes.slice();
    for (let n = lista.length; n < primera.total; n += 40) {
      if (seq !== consulta) return null;
      const pagina = await api('listar', { ...f, offset: n });
      lista.push(...pagina.ordenes);
      if (pagina.ordenes.length < 40) break;
    }
    const norm = x => VJ.normTexto(String(x || '')).toUpperCase();
    const doc = x => norm(x).replace(/[.\s-]/g, '');
    const q = norm(f.buscar);
    const filtrados = lista.filter(o => {
      const a = datos(o);
      return (!f.estado || estadoOrden(o) === f.estado) &&
        (!f.visita || norm(a.diaVisita || 'Sin asignar') === norm(f.visita)) &&
        (!q || [o.numero, o.numeroFactura, o.cliente.nombre, a.documento, a.codigo, a.asesor, a.zona].some(x => norm(x).includes(q)) || (doc(q) && doc(a.documento).includes(doc(q))));
    });
    const dias = new Map();
    for (const o of filtrados) {
      const d = dias.get(o.dia) || { dia: o.dia, centavos: 0, cantidad: 0 };
      if (o.situacion !== 'Anulada') { d.cantidad++; d.centavos += Math.round(100 * o.totales.final); }
      dias.set(o.dia, d);
    }
    return { total: filtrados.length, ordenes: filtrados.slice(f.offset, f.offset + 40), dias: [...dias.values()] };
  }
  async function listar() {
    if (!token) return;
    const seq = ++consulta;
    mensaje('Consultando órdenes…');
    ordenes = [];
    seleccion = null;
    for (const id of ['tablaPV', 'totalesPV', 'editorPV', 'seleccionPV']) $(id).replaceChildren();
    $('paginacionPV').hidden = true;
    $('detallePV').hidden = true;
    try {
      const filtros = { desde: $('desdePV').value, hasta: $('hastaPV').value, asesor: $('asesorPV').value,
        buscar: $('buscarPV').value.trim(), visita: $('visitaPV').value, estado: estadoFiltro, offset };
      let r = await api('listar', filtros);
      if (seq !== consulta) return;
      if (!Array.isArray(r.dias)) r = await listarAnterior(r, filtros, seq);
      if (!r || seq !== consulta) return;
      $('totalesPV').innerHTML = tablaTotales(r.dias);
      ordenes = r.ordenes;
      seleccion = null;
      $('editorPV').replaceChildren();
      $('tablaPV').innerHTML = ordenes.length
        ? `<div class="pv-tabla"><table><thead><tr><th>Fecha</th><th>Orden</th><th>Factura</th><th>Cliente y documento</th><th>Vendedor y zona</th><th>Día de visita</th><th>Estado</th><th>Total</th><th>Revisado</th><th>Elaborado</th><th>Acciones</th></tr></thead><tbody>${ordenes.map(filaPedido).join('')}</tbody></table></div>`
        : '<p>No hay órdenes para esta consulta.</p>';
      $('seleccionPV').innerHTML =
        '<option value="">Selecciona una orden</option>' +
        ordenes
          .map(
            (o, i) =>
              `<option value="${i}">${esc(o.numero)} · ${esc(o.cliente.nombre)} · ${esc(o.situacion)}</option>`
          )
          .join('');
      $('paginaPV').textContent = r.total
        ? `${offset + 1}–${offset + ordenes.length} de ${r.total}`
        : '0 órdenes';
      $('prevPV').disabled = !offset;
      $('nextPV').disabled = offset + ordenes.length >= r.total;
      $('paginacionPV').hidden = false;
      mensaje('');
    } catch (e) {
      if (seq === consulta) mensaje(e.message);
    }
  }
  function ver(o) {
    const a = datos(o),
      c = o.cliente;
    $('detallePV').innerHTML = `<h2>Orden ${esc(o.numero)}</h2><dl class="pv-datos">
      <dt>Fecha</dt><dd>${esc(fecha(o.registrado_en))}</dd><dt>Estado</dt><dd>${esc(o.situacion)} · revisión ${o.version}</dd>
      <dt>Factura</dt><dd>${esc(o.numeroFactura || 'Pendiente')}</dd><dt>Día de visita</dt><dd>${esc(a.diaVisita || 'Sin asignar')}</dd><dt>Cliente</dt><dd>${esc(c.nombre)}</dd><dt>Documento</dt><dd>${esc(a.documento || 'Sin vincular')}</dd><dt>Código</dt><dd>${esc(a.codigo || '—')}</dd>
      <dt>Vendedor de la factura</dt><dd>${esc(a.asesor || 'Sin vincular')}</dd><dt>Zona</dt><dd>${esc(a.zona || '—')}</dd>
      ${[
        ['Teléfono', c.telefono],
        ['Dirección', c.direccion],
        ['Nota', c.nota]
      ]
        .filter((x) => x[1])
        .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`)
        .join('')}</dl>
      ${o.detalleIncompleto ? '<p>El registro anterior conserva el total, pero el detalle original está incompleto.</p>' : ''}<div class="pv-tabla"><table><thead><tr><th>Producto</th><th>Cantidad</th><th>Precio unitario</th><th>Importe</th></tr></thead><tbody>${o.lineas.map((l) => `<tr><td>${esc(l.producto)}</td><td>${l.q}</td><td>${dinero(l.precioFinal)}</td><td>${dinero(l.totalLinea)}</td></tr>`).join('')}</tbody></table></div>
      ${o.totales.pedido ? `<p>Descuento sobre el pedido · ${dinero(o.totales.pedido)}</p>` : ''}<p><strong>Total · ${dinero(o.totales.final)}</strong></p><p>${avisoDocumento}</p><button class="btn" id="imprimirPV">Imprimir comprobante</button>${admin ? '<button class="btn" id="gestionarPV">Gestionar esta orden</button>' : ''}`;
    $('detallePV').hidden = false;
    $('detallePV').scrollIntoView({ block: 'start' });
    $('imprimirPV').onclick = () => window.print();
    if (admin)
      $('gestionarPV').onclick = () => {
        $('seleccionPV').value = String(ordenes.indexOf(o));
        panel(true);
      };
  }
  function fila(l) {
    return `<tr data-linea-pv="${Number(l.id)}"><td>${esc(l.producto)}</td><td><input type="number" aria-label="Cantidad" value="${l.q}" min="1" max="1000000" step="1" required></td><td><button type="button" class="btn" data-quitar-pv>Quitar</button></td></tr>`;
  }
  function editor() {
    const valor = $('seleccionPV').value;
    seleccion = valor === '' ? null : ordenes[Number(valor)];
    const o = seleccion;
    if (!o) {
      $('editorPV').replaceChildren();
      return;
    }
    $('editorPV').innerHTML =
      `<p>${esc(o.situacion)} · revisión ${o.version} · ${esc(datos(o).asesor || 'Sin vincular')} · ${dinero(o.totales.final)}</p>
      <button type="button" class="btn" id="auditarPV">Ver revisiones</button><div id="auditoriaPV"></div>`;
    if (o.situacion === 'Anulada') return;
    $('editorPV').insertAdjacentHTML(
      'beforeend',
      `<form id="cambioPV">
      <div class="pv-tabla"><table><thead><tr><th>Producto</th><th>Cantidad</th><th></th></tr></thead><tbody id="lineasPV">${o.lineas.map(fila).join('')}</tbody></table></div>
      <label class="campo"><span>Agregar producto del catálogo</span><input id="productoPV" list="catalogoPV" placeholder="ID o elige un producto"><datalist id="catalogoPV"></datalist></label><button class="btn" type="button" id="agregarPV">Agregar línea</button>
      <details ${o.asignacion ? '' : 'open'}><summary>Vincular o cambiar perfil de cliente</summary><label class="campo"><span>Documento</span><input id="docPV" autocomplete="off"></label><label class="campo"><span>Código del cliente</span><input id="codigoPV" autocomplete="off"></label></details>
      <label class="campo"><span>Nota de la orden</span><textarea id="notaPV" maxlength="500">${esc(o.cliente.nota || '')}</textarea></label>
      <label class="campo"><span>Motivo del cambio o anulación</span><input id="motivoPV" maxlength="300" required></label>
      <button class="btn btn-primario" type="submit">Guardar modificación</button><button class="btn pv-anular" type="button" id="anularPV">Anular orden</button></form>`
    );
    if (productos) opciones();
  }
  function opciones() {
    if ($('catalogoPV'))
      $('catalogoPV').innerHTML = productos
        .filter((p) => p.precio > 0 && p.stock > 0)
        .map((p) => `<option value="${p.id}">${esc(p.producto)}</option>`)
        .join('');
  }
  async function catalogo() {
    if (!productos) {
      const r = await fetch(VJ.TIENDA.archivoProductos, { cache: 'no-store' });
      if (!r.ok) throw new Error('No se pudo leer el catálogo.');
      productos = VJ.normalizarInventario(await r.json()).productos;
      opciones();
    }
  }
  async function cambiar(anular) {
    const o = seleccion,
      form = $('cambioPV'),
      motivo = $('motivoPV').value.trim();
    if (!admin || !o || !motivo) {
      mensaje('Indica el motivo.');
      return;
    }
    if (
      !confirm(
        anular ? '¿Anular definitivamente esta orden?' : '¿Guardar una nueva revisión de esta orden?'
      )
    )
      return;
    const lineas = Array.from(form.querySelectorAll('[data-linea-pv]'), (r) => ({
      id: Number(r.dataset.lineaPv),
      q: Number(r.querySelector('input').value)
    }));
    const botones = Array.from(form.querySelectorAll('button'));
    botones.forEach((b) => (b.disabled = true));
    const cred = token;
    try {
      const r = await api(anular ? 'anular' : 'editar', {
        id: o.id,
        version: o.version,
        motivo,
        lineas,
        nota: $('notaPV').value,
        documento: $('docPV').value,
        codigo: $('codigoPV').value
      });
      if (cred !== token) return;
      panel(false);
      await listar();
      mensaje('Orden ' + r.orden.situacion.toLowerCase() + ' · revisión ' + r.orden.version + '.');
    } catch (e) {
      mensaje(e.message);
    } finally {
      botones.forEach((b) => (b.disabled = false));
    }
  }
  function abrirPanel(cuenta) {
    admin = cuenta?.rol === 'admin';
    inventario = admin || cuenta?.rol === 'inventario';
    $('estadosPV').hidden = !cuenta;
    $('accesoGithubPV').hidden = !inventario;
    $('clavePV').value = '';
    $('credencialPV').value = '';
    $('accesoPV').hidden = true;
    $('trabajoPV').hidden = false;
    $('cuentaPV').textContent = cuenta?.nombre || 'Acceso general';
    $('verGestion').hidden = !admin;
    $('filtroAsesor').hidden = !inventario;
    $('identificacionPV').hidden = Boolean(cuenta);
    $('credencialPV').disabled = Boolean(cuenta);
    $('paginacionPV').hidden = true;
    panel(false);
    if (!cuenta) {
      mensaje(VJ.urlConector()
        ? 'Para ver tus órdenes, indica tu acceso privado y pulsa Consultar.'
        : 'Para consultar órdenes, administración debe conectar el panel con Google Apps Script.');
      $('credencialPV').focus();
    }
  }
  async function entrar(e) {
    e.preventDefault();
    const entrada = e.currentTarget === $('accesoPV');
    const campo = entrada ? $('clavePV') : $('credencialPV');
    const clave = campo.value.trim();
    const intento = ++consulta;
    const boton = e.currentTarget.querySelector('[type="submit"]');
    boton.disabled = true;
    try {
      if (entrada && await VJ.esClaveAcceso(clave)) {
        if (intento === consulta) abrirPanel(null);
        return;
      }
      if (!/^[a-f0-9]{64}$/i.test(clave))
        throw new Error(entrada ? 'Clave de entrada incorrecta.' : 'Introduce el acceso privado emitido para tu cuenta.');
      const cuenta = await VJ.conector('pv.sesion', { token: clave }, 65000);
      if (intento !== consulta) return;
      token = clave;
      abrirPanel(cuenta);
      await listar();
    } catch (err) {
      if (intento === consulta) {
        mensaje(err.message);
        campo.select();
      }
    } finally {
      boton.disabled = false;
    }
  }
  $('accesoPV').onsubmit = entrar;
  $('salirPV').onclick = salir;
  window.addEventListener('pagehide', salir);
  $('verListado').onclick = () => panel(false);
  $('verGestion').onclick = () => panel(true);
  $('filtrosPV').onsubmit = (e) => {
    e.preventDefault();
    offset = 0;
    if (!token) return entrar(e);
    listar();
  };
  $('prevPV').onclick = () => {
    offset = Math.max(0, offset - 40);
    listar();
  };
  $('nextPV').onclick = () => {
    offset += 40;
    listar();
  };
  $('estadosPV').onclick = e => {
    const boton = e.target.closest('[data-estado]');
    if (!boton) return;
    elegirEstado(boton.dataset.estado); offset = 0; listar();
  };
  const buscar = VJ.debounce(() => { offset = 0; listar(); }, 350);
  $('buscarPV').oninput = buscar;
  $('visitaPV').onchange = buscar;
  function leerControl(fila, o) {
    return { id: o.id, version: o.version, factura: fila.querySelector('[data-factura]').value.trim(),
      revisado: fila.querySelector('[data-marca="revisado"]').checked, elaborado: fila.querySelector('[data-marca="elaborado"]').checked };
  }
  $('tablaPV').oninput = e => {
    if (!e.target.matches('[data-factura]')) return;
    const fila = e.target.closest('[data-orden]'), o = ordenes[Number(fila.dataset.orden)];
    borradores.set(o.id, leerControl(fila, o));
  };
  $('tablaPV').onchange = e => {
    const fila = e.target.closest('[data-orden]');
    if (!fila || !e.target.matches('[data-marca]')) return;
    const revisado = fila.querySelector('[data-marca="revisado"]'), elaborado = fila.querySelector('[data-marca="elaborado"]');
    if (e.target === revisado && !revisado.checked) elaborado.checked = false;
    if (elaborado.checked) revisado.checked = true;
    const o = ordenes[Number(fila.dataset.orden)];
    borradores.set(o.id, leerControl(fila, o));
  };
  $('tablaPV').onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const fila = b.closest('[data-orden]'), o = ordenes[Number(fila.dataset.orden)];
    if (b.hasAttribute('data-detalle')) { ver(o); return; }
    if (!inventario || !b.hasAttribute('data-guardar')) return;
    const cred = token;
    const pat = $('githubPV').value.trim() || VJ.almacen('sessionStorage').getItem('vj_token') || VJ.almacen('localStorage').getItem('vj_token');
    if (!pat) { mensaje('Introduce el token de GitHub de Inventario.'); $('githubPV').focus(); return; }
    const cambio = leerControl(fila, o);
    if (cambio.revisado === !!o.inventario?.revisado && cambio.elaborado === !!o.inventario?.elaborado && cambio.factura === (o.numeroFactura || '')) {
      mensaje('Esta orden ya tiene guardados esos valores.'); return;
    }
    fila.inert = true;
    try {
      mensaje('Guardando el control de inventario…');
      const inicio = await api('prepararControl', cambio);
      if (cred !== token) return;
      if (!inicio.guardado) {
        await PVInventario.guardarConstancia(inicio.firma, pat);
        if (cred !== token) return;
        await api('guardarControl', cambio);
      }
      if (cred !== token) return;
      borradores.delete(o.id);
      offset = 0; await listar();
      if (cred === token) mensaje('Control de inventario guardado para ' + o.numero + '.');
    } catch (err) {
      if (cred === token) mensaje(err.message === 'Operación desconocida.' ? 'Actualiza la implementación de Apps Script a la versión 2.1 para guardar el control.' : err.message);
    } finally { fila.inert = false; }
  };
  $('seleccionPV').onchange = editor;
  $('editorPV').onfocusin = (e) => {
    if (e.target.id === 'productoPV') catalogo().catch((err) => mensaje(err.message));
  };
  $('editorPV').onsubmit = (e) => {
    e.preventDefault();
    cambiar(false);
  };
  $('editorPV').onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b || !admin) return;
    if (b.hasAttribute('data-quitar-pv')) b.closest('tr').remove();
    if (b.id === 'anularPV') cambiar(true);
    if (b.id === 'auditarPV') {
      const destino = $('auditoriaPV');
      try {
        const r = await api('revisiones', { id: seleccion.id });
        destino.innerHTML =
          '<ol>' +
          r.eventos
            .map(
              (v) =>
                `<li>Revisión ${v.version} · ${esc(fecha(v.fecha))} · ${esc(v.accion)} · ${esc(v.actor)} ${esc(v.motivo || '')}${/^[a-f0-9]{64}$/.test(v.constancia || '') ? ` · <a href="https://github.com/Venejugosserver/CATALOGO-1/commits/registro-pedidos/registros/${v.constancia}.txt" target="_blank" rel="noopener">Registro en GitHub</a>` : ''}</li>`
            )
            .join('') +
          '</ol>';
      } catch (err) {
        mensaje(err.message);
      }
    }
    if (b.id === 'agregarPV') {
      try {
        await catalogo();
        const id = Number($('productoPV').value);
        const p = productos.find((x) => x.id === id && x.precio > 0 && x.stock > 0);
        if (!p || $('lineasPV').querySelector(`[data-linea-pv="${id}"]`))
          throw new Error('Elige un producto disponible que aún no figure en la orden.');
        $('lineasPV').insertAdjacentHTML('beforeend', fila({ ...p, q: 1 }));
        $('productoPV').value = '';
      } catch (err) {
        mensaje(err.message);
      }
    }
  };
})();
