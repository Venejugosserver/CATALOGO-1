(() => {
  'use strict';
  const $ = (id) => document.getElementById(id),
    { esc, dinero } = VJ;
  const avisoDocumento = VJ.TIENDA.avisoDocumento;
  let token = '',
    admin = false,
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
  function salir() {
    consulta++;
    token = '';
    admin = false;
    ordenes = [];
    seleccion = null;
    offset = 0;
    $('trabajoPV').hidden = true;
    $('accesoPV').hidden = false;
    $('clavePV').value = '';
    for (const id of ['tablaPV', 'editorPV', 'detallePV', 'seleccionPV', 'cuentaPV', 'paginaPV'])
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
  async function listar() {
    if (!token) return;
    const seq = ++consulta;
    mensaje('Consultando órdenes…');
    $('detallePV').hidden = true;
    try {
      const r = await api('listar', {
        desde: $('desdePV').value,
        hasta: $('hastaPV').value,
        asesor: $('asesorPV').value,
        offset
      });
      if (seq !== consulta) return;
      ordenes = r.ordenes;
      seleccion = null;
      $('editorPV').replaceChildren();
      $('tablaPV').innerHTML = ordenes.length
        ? `<div class="pv-tabla"><table><thead><tr><th>Fecha</th><th>Orden</th><th>Cliente y documento</th><th>Vendedor de la factura</th><th>Zona</th><th>Estado</th><th>Total</th><th></th></tr></thead><tbody>${ordenes.map((o, i) => `<tr><td>${esc(fecha(o.registrado_en))}</td><td>${esc(o.numero)}</td><td>${esc(o.cliente.nombre)}<br>${esc(datos(o).documento || 'Sin vincular')}</td><td>${esc(datos(o).asesor || 'Sin vincular')}</td><td>${esc(datos(o).zona || '—')}</td><td>${esc(o.situacion)}</td><td>${dinero(o.totales.final)}</td><td><button class="btn" data-detalle="${i}">Ver orden</button></td></tr>`).join('')}</tbody></table></div>`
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
      <dt>Cliente</dt><dd>${esc(c.nombre)}</dd><dt>Documento</dt><dd>${esc(a.documento || 'Sin vincular')}</dd><dt>Código</dt><dd>${esc(a.codigo || '—')}</dd>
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
    $('clavePV').value = '';
    $('credencialPV').value = '';
    $('accesoPV').hidden = true;
    $('trabajoPV').hidden = false;
    $('cuentaPV').textContent = cuenta?.nombre || 'Acceso general';
    $('verGestion').hidden = !admin;
    $('filtroAsesor').hidden = !admin;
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
  $('tablaPV').onclick = (e) => {
    const b = e.target.closest('[data-detalle]');
    if (b) ver(ordenes[Number(b.dataset.detalle)]);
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
                `<li>Revisión ${v.version} · ${esc(fecha(v.fecha))} · ${esc(v.accion)} · ${esc(v.actor)} ${esc(v.motivo || '')}</li>`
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
