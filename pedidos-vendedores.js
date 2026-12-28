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
    productos = null,
    vista = 'analitica',
    asesorSel = '',
    nombresAsesores = [],
    statsAsesores = new Map(),
    totalesMes = { pedidos: 0, clientes: 0, centavos: 0, anulados: 0 },
    mesStats = '',
    mesCargado = '',
    consultaAnalitica = 0,
    mes = mesDe(new Date());
  function mesDe(f) {
    const [y, m] = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas', year: 'numeric', month: '2-digit' })
      .format(f).split('-').map(Number);
    return { y, m };
  }
  const diaDeOrden = Visitas.diaPedido;
  const hoyCaracas = () => diaDeOrden({registrado_en:new Date()});
  if (window.self !== window.top) document.body.classList.add('pv-integrado');
  const DIAS = Visitas.dias;
  const DIAS_CORTOS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const normDia = (x) => VJ.normTexto(String(x || '')).toUpperCase();
  // 1 = lunes … 7 = domingo; 0 = sin asignar
  const numVisita = (texto) => DIAS.findIndex((d) => normDia(d) === normDia(texto)) + 1;
  const numFecha = (iso) => {
    const [y, m, d] = String(iso).split('-').map(Number);
    return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
  };
  const chipDia = (texto, desdeMaestro) => {
    const dias = Visitas.leer(texto);
    if (!dias) return '<span class="pv-dia dia-0">Revisar · ' + esc(texto) + '</span>';
    if (!dias.length) return '<span class="pv-dia dia-0">Sin asignar</span>';
    return dias.map(d => '<span class="pv-dia dia-' + numVisita(d) + '">' + d + '</span>').join(' ') +
      (desdeMaestro ? '<small class="pv-origen">Maestro actual</small>' : '');
  };
  // El día de registro determina qué pendientes mostrar. Una visita del mes
  // puede proceder de una orden registrada al final del mes anterior.
  function resumenVisitas(lista, desde, hasta) {
    const agenda = {}, pendientes = [];
    let sinAsignar = 0, mesSiguiente = 0;
    for (const o of lista) {
      if (o.situacion === 'Anulada') continue;
      const registro = diaDeOrden(o), cita = Visitas.cita(o);
      if (cita && cita.fecha >= desde && cita.fecha <= hasta)
        agenda[cita.fecha] = (agenda[cita.fecha] || 0) + 1;
      if (registro < desde || registro > hasta) continue;
      if (!cita) {
        sinAsignar++;
        if (pendientes.length < 5) pendientes.push(o);
      }
      else if (cita.fecha > hasta) mesSiguiente++;
    }
    return {agenda, sinAsignar, mesSiguiente, pendientes};
  }
  function tablaSinVisita(pendientes, cantidad) {
    if (!verAgenda || !pendientes?.length) return '';
    const filas = pendientes.map(o => {
      const a = datos(o);
      const motivo = !a.documento || !a.asesor || !a.codigo || a.codigo === '0' ? 'Revisar vínculo con el maestro'
        : Visitas.leer(a.diaVisita) === null ? 'Revisar formato del día' : 'Falta día de visita';
      return `<tr><td>${esc(diaDeOrden(o).split('-').reverse().join('/'))}</td><td>${esc(o.numero)}</td>
        <td>${esc(o.numeroFactura || '—')}</td><td>${esc(o.cliente?.nombre || '—')}</td><td>${esc(a.asesor || '—')}</td><td>${motivo}</td></tr>`;
    });
    return `<div class="pv-tabla"><table aria-label="Pedidos sin día de visita"><thead><tr>
      <th>Registro</th><th>Orden</th><th>Factura</th><th>Cliente</th><th>Vendedor</th><th>Revisión</th>
      </tr></thead><tbody>${filas.join('')}</tbody></table></div>` +
      (cantidad > filas.length ? `<p>Se muestran ${filas.length} de ${Number(cantidad)} pedidos sin día.</p>` : '');
  }
  function renderVisitas(data) {
    const {agenda, sinAsignar = data.visitas?.[0], mesSiguiente, advertencia, provisional} = data;
    const conteos = Array(8).fill(0);
    for (const [iso,n] of Object.entries(agenda || {})) conteos[numFecha(iso)] += n;
    const total = conteos.reduce((a,b) => a+b, 0);
    conteos[0] = sinAsignar;
    $('notaVisitasPV').textContent = provisional
      ? 'Días guardados en los pedidos. Abre «Visitas programadas» para comprobar los que faltan con el maestro.'
      : agenda ? (agendaEnServidor ? '' : 'Agenda calculada en este panel. ') + 'Pulsa un día para consultar sus pedidos. Los totales excluyen anulados.'
      : 'Pulsa «Visitas programadas» para calcular la agenda del mes.';
    $('diasVisitaPV').innerHTML = [...DIAS, 'Sin asignar'].map((dia,i) => {
      const n = (i+1)%8;
      return '<button type="button" class="dia-' + n + (!n && sinAsignar ? ' pv-pendiente' : '') + '" data-visita="' + dia + '">' + dia +
        '<strong>' + (agenda && conteos[n] != null ? Number(conteos[n]) : 'Ver') + '</strong></button>';
    }).join('');
    const estado = $('estadoAgendaPV');
    estado.hidden = !agenda || (!verAgenda && !sinAsignar && !advertencia);
    estado.replaceChildren();
    if (estado.hidden) return;
    estado.classList.toggle('pv-pendiente', !!(sinAsignar || advertencia));
    const cantidad = n => Number(n) + (n === 1 ? ' pedido' : ' pedidos');
    const resumen = total ? cantidad(total) + (total === 1 ? ' programado' : ' programados') + ' en ' + nombreMes(mes)
      : 'Sin visitas programadas en ' + nombreMes(mes);
    const notas = [];
    if (advertencia) notas.push(advertencia);
    if (sinAsignar) notas.push('Revisa la columna H «Día de visita» del maestro activo. Los pedidos sin día se consultan por fecha de registro.');
    if (mesSiguiente) notas.push(cantidad(mesSiguiente) + (mesSiguiente === 1 ? ' pasa' : ' pasan') + ' al mes siguiente.');
    if (!total && !sinAsignar && !mesSiguiente)
      notas.push(data.totales.pedidos ? 'Revisa los pedidos registrados en el mes y las visitas del mes siguiente.' : 'No hay pedidos vigentes registrados en este mes.');
    estado.innerHTML = '<strong>' + esc(resumen) + (sinAsignar ? ' · ' + cantidad(sinAsignar) + ' sin día de visita' : '') + '</strong>' +
      (notas.length ? '<p>' + esc(notas.join(' ')) + '</p>' : '<br>') +
      tablaSinVisita(data.pendientes, sinAsignar) +
      (sinAsignar ? '<button class="btn btn-azul" data-visita="Sin asignar">Ver sin asignar (' + Number(sinAsignar) + ')</button>' : '') +
      (total ? '<button class="btn btn-azul" data-visita="Programadas">Ver visitas del mes</button>' : '') +
      '<button class="btn" data-visita="">Ver pedidos del mes</button>' +
      (mesSiguiente || (!total && !sinAsignar && data.totales.pedidos) ? '<button class="btn" data-siguiente>Ver mes siguiente</button>' : '') +
      (sinAsignar && inventario && window.frameElement ? '<button class="btn" data-maestro>Revisar maestro de clientes</button>' : '');
  }
  const iniciales = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  const montoCorto = (c) => {
    const usd = c / 100;
    return usd >= 10000 ? '$' + (usd / 1000).toLocaleString('es-VE', { maximumFractionDigits: 1 }) + 'k' : dinero(usd);
  };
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
  let visitasEnServidor = null, agendaEnServidor = false, verAgenda = false;
  function salir() {
    consulta++;
    visitasEnServidor = null;
    agendaEnServidor = verAgenda = false;
    token = '';
    admin = false;
    inventario = false;
    borradores.clear();
    elegirEstado('');
    $('githubPV').value = '';
    ordenes = [];
    seleccion = null;
    offset = 0;
    asesorSel = '';
    nombresAsesores = [];
    statsAsesores = new Map();
    totalesMes = { pedidos: 0, clientes: 0, centavos: 0, anulados: 0 };
    mesStats = '';
    mesCargado = '';
    consultaAnalitica++;
    mes = mesDe(new Date());
    $('trabajoPV').hidden = true;
    $('accesoPV').hidden = false;
    $('clavePV').value = '';
    $('filtroVendedoresPV').value = '';
    for (const id of ['tablaPV', 'editorPV', 'detallePV', 'seleccionPV', 'cuentaPV', 'paginaPV', 'totalesPV', 'vendedoresPV', 'kpisPV', 'calendarioPV', 'semanaPV', 'semanaClPV', 'diasVisitaPV', 'notaVisitasPV', 'estadoAgendaPV', 'notaCalendarioPV', 'leyendaPV', 'mesPV', 'mesLateralPV', 'asesorActivoPV'])
      $(id).replaceChildren();
    $('filtrosPV').reset();
    colorVisita();
    $('detallePV').hidden = true;
    mensaje('');
  }
  function panel(nombre) {
    if (nombre === true) nombre = 'gestion';
    if (nombre === false) nombre = 'listado';
    if (nombre === 'gestion' && !admin) return;
    vista = nombre;
    $('gestionPV').hidden = nombre !== 'gestion';
    $('listadoPV').hidden = nombre !== 'listado';
    $('analiticaPV').hidden = nombre !== 'analitica';
    $('detallePV').hidden = true;
    $('verAnalitica').setAttribute('aria-current', nombre === 'analitica' ? 'page' : 'false');
    $('verListado').setAttribute('aria-current', nombre === 'listado' ? 'page' : 'false');
    $('verGestion').setAttribute('aria-current', nombre === 'gestion' ? 'page' : 'false');
    mensaje('');
    if (nombre === 'gestion') editor();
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
    const cita = Visitas.cita(o);
    const visita = cita
      ? chipDia(cita.dia, false) + '<br>' + cita.fecha.split('-').reverse().join('/') +
        (o.visitaDesdeMaestro ? '<small class="pv-origen">Maestro actual</small>' : '')
      : chipDia(a.diaVisita, o.visitaDesdeMaestro);
    const borrador = borradores.get(o.id);
    if (borrador && borrador.version !== o.version) borradores.delete(o.id);
    const control = borradores.get(o.id) || o.inventario || {};
    const numero = borradores.get(o.id)?.factura ?? o.numeroFactura ?? '';
    const editable = inventario && estado !== 'anulada';
    const factura = editable ? `<input data-factura maxlength="80" aria-label="Número de factura" value="${esc(numero)}">` : esc(o.numeroFactura || '—');
    const marca = (llave, etiqueta) => editable
      ? `<input type="checkbox" data-marca="${llave}" aria-label="${etiqueta} ${esc(o.numero)}" ${control[llave] ? 'checked' : ''}>`
      : control[llave] ? 'Sí' : '—';
    return `<tr data-orden="${i}" class="dia-${numFecha(cita?.fecha || diaDeOrden(o))}"><td>${esc(fecha(o.registrado_en))}</td><td>${visita}</td><td>${esc(o.numero)}</td><td>${factura}</td><td>${esc(o.cliente.nombre)}<br>${esc(a.documento || 'Sin vincular')}</td><td>${esc(a.asesor || 'Sin vincular')}<br>${esc(a.zona || '—')}</td><td>${etiquetas[estado]}</td><td>${dinero(o.totales.final)}</td><td>${marca('revisado','Revisado')}</td><td>${marca('elaborado','Elaborado')}</td><td><button class="btn" data-detalle="${i}">Ver orden</button>${editable ? '<button class="btn btn-azul" data-guardar>Guardar</button>' : ''}</td></tr>`;
  }
  function tablaTotales(dias, programada) {
    if (!dias.length) return '';
    return `<h3>${programada ? 'Total por visita programada' : 'Total por fecha del pedido'}</h3><div class="pv-tabla"><table><thead><tr><th>Fecha</th><th>Pedidos vigentes</th><th>Total USD</th></tr></thead><tbody>${dias.map(d => `<tr class="dia-${numFecha(d.dia)}"><td>${esc(programada ? d.dia.split('-').reverse().join('/') : d.dia)} <span class="pv-dia dia-${numFecha(d.dia)}">${DIAS_CORTOS[numFecha(d.dia) - 1]}</span></td><td>${d.cantidad}</td><td>${dinero(d.centavos / 100)}</td></tr>`).join('')}</tbody></table></div>`;
  }
  // Para versiones que guardaban el día solo al crear la orden. Consulta únicamente
  // perfiles de órdenes autorizadas, con el mismo documento, código y asesor.
  async function recuperarVisitas(lista, vigente) {
    const grupos = new Map();
    lista.forEach((orden, i) => {
      const {documento, codigo, asesor, diaVisita} = datos(orden);
      if (!documento || !asesor || !codigo || codigo === '0' || Visitas.leer(diaVisita)?.length !== 0) return;
      const clave = JSON.stringify([documento, codigo, asesor]);
      if (!grupos.has(clave)) grupos.set(clave, {documento, codigo, asesor, indices:[]});
      grupos.get(clave).indices.push(i);
    });
    // Evita disparar una consulta por cada cliente en un histórico masivo.
    if (grupos.size > 40) return 'Hay más de 40 clientes sin visita. Acota las fechas o actualiza Pedidos.gs para consultar el maestro por lotes.';
    const cola = [...grupos.values()];
    let fallo = false;
    async function consultar() {
      while (vigente() && cola.length) {
        const {documento, codigo, asesor, indices} = cola.shift();
        try {
          const {perfil} = await VJ.conector('pv.perfil', {documento, codigo, asesor}, 20000);
          if (!vigente()) return;
          if (perfil?.documento !== documento || normDia(perfil.asesor) !== normDia(asesor) ||
              !Visitas.leer(perfil.diaVisita)?.length) continue;
          for (const i of indices) {
            const o = lista[i];
            lista[i] = {...o, asignacion:{...o.asignacion, diaVisita:perfil.diaVisita}, visitaDesdeMaestro:true};
          }
        } catch { fallo = true; }
      }
    }
    await Promise.all([consultar(), consultar(), consultar()]);
    return fallo ? 'No se pudieron verificar todas las visitas. Revisa las órdenes sin asignar.' : '';
  }
  // Mientras el conector anterior no filtre estos días, se completa la
  // consulta del rol actual antes de paginar y calcular los totales.
  async function listarAnterior(primera, f, vigente, remotos) {
    const lista = remotos.offset ? [] : primera.ordenes.slice();
    for (let n = lista.length; n < primera.total; n += 40) {
      if (!vigente()) return null;
      const pagina = await api('listar', { ...remotos, offset: n });
      lista.push(...pagina.ordenes);
      if (pagina.ordenes.length < 40) break;
    }
    if (!vigente()) return null;
    const advertencia = (f.programada || f.visita) && !visitasEnServidor ? await recuperarVisitas(lista, vigente) : '';
    if (!vigente()) return null;
    if (f.resumen) return {...resumenVisitas(lista, f.desde, f.hasta), advertencia};
    const norm = x => VJ.normTexto(String(x || '')).toUpperCase();
    const doc = x => norm(x).replace(/[.\s-]/g, '');
    const q = norm(f.buscar);
    const fechas = new Map();
    const filtrados = lista.filter(o => {
      const a = datos(o);
      const cita = Visitas.cita(o);
      if (f.programada && (!cita || (f.visita && cita.dia !== f.visita))) return false;
      if (!f.programada && f.visita === 'Sin asignar' && cita) return false;
      const dia = f.programada ? cita.fecha : diaDeOrden(o);
      if ((f.desde && dia < f.desde) || (f.hasta && dia > f.hasta)) return false;
      fechas.set(o,dia);
      return (!f.diaPedido || numFecha(diaDeOrden(o)) === f.diaPedido) &&
        (!f.estado || estadoOrden(o) === f.estado) &&
        (!q || [o.numero, o.numeroFactura, o.cliente.nombre, a.documento, a.codigo, a.asesor, a.zona, a.diaVisita].some(x => norm(x).includes(q)) || (doc(q) && doc(a.documento).includes(doc(q))));
    });
    if (f.programada) filtrados.sort((a,b) => fechas.get(a).localeCompare(fechas.get(b)));
    const dias = new Map();
    for (const o of filtrados) {
      const dia = fechas.get(o);
      const d = dias.get(dia) || { dia, centavos: 0, cantidad: 0 };
      if (o.situacion !== 'Anulada') { d.cantidad++; d.centavos += Math.round(100 * o.totales.final); }
      dias.set(dia, d);
    }
    return { total: filtrados.length, ordenes: filtrados.slice(f.offset, f.offset + 40), dias: [...dias.values()], advertencia };
  }
  async function consultarOrdenes(f, vigente) {
    if (f.desde && f.hasta && f.desde > f.hasta) throw new Error('Revisa el intervalo de fechas.');
    const local = (f.programada && !agendaEnServidor) || (f.visita && !visitasEnServidor);
    if (!local) {
      const r = await api('listar', f);
      if (!vigente()) return null;
      if (!f.programada || r.programadaAplicada) {
        return !Array.isArray(r.dias) || (f.diaPedido && r.diaPedidoAplicado !== f.diaPedido)
          ? listarAnterior(r, f, vigente, f) : r;
      }
    }
    // Los conectores anteriores filtran por registro. Se incluyen hasta seis días
    // anteriores y se aplica el intervalo de visita antes de paginar o sumar.
    const remotos = {...f, visita:'', programada:false, offset:0,
      desde:f.programada && f.desde ? Visitas.desplazar(f.desde,-6) : f.desde};
    delete remotos.resumen;
    const r = await api('listar', remotos);
    return vigente() ? listarAnterior(r, f, vigente, remotos) : null;
  }
  function sinOrdenes(f) {
    const dia = numVisita(f.visita);
    const ayuda = dia > 0 ? `No hay órdenes con visita el ${esc(f.visita.toLowerCase())} para estos filtros. Las órdenes sin día asignado se consultan por separado.`
      : f.diaPedido ? `No hay órdenes registradas el ${DIAS[f.diaPedido - 1].toLowerCase()} para estos filtros.`
      : 'No hay órdenes para esta consulta.';
    return `<div class="pv-vacio"><p>${ayuda}</p>
      ${dia > 0 ? `<button class="btn btn-azul" data-dia-pedido="${dia}">Ver pedidos hechos el ${esc(f.visita.toLowerCase())}</button>
        <button class="btn" data-sin-visita>Ver sin asignar</button>` : ''}
      ${f.diaPedido || f.visita ? '<button class="btn" data-todos-dias>Todos los días</button>' : ''}
      <button class="btn" data-limpiar-filtros>Limpiar filtros</button></div>`;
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
      const visita = $('visitaPV').value;
      const filtros = { desde: $('desdePV').value, hasta: $('hastaPV').value, asesor: $('asesorPV').value,
        buscar: $('buscarPV').value.trim(), visita: visita === 'Programadas' ? '' : visita,
        programada: !!visita && visita !== 'Sin asignar', diaPedido: Number($('diaPedidoPV').value), estado: estadoFiltro, offset };
      const r = await consultarOrdenes(filtros, () => seq === consulta);
      if (!r || seq !== consulta) return;
      if (offset > 0 && !r.ordenes.length) { offset = 0; return listar(); }
      $('totalesPV').innerHTML = tablaTotales(r.dias, filtros.programada);
      ordenes = r.ordenes;
      seleccion = null;
      $('editorPV').replaceChildren();
      $('tablaPV').innerHTML = ordenes.length
        ? `<div class="pv-tabla"><table><thead><tr><th>Fecha del pedido</th><th>Visita programada</th><th>Orden</th><th>Factura</th><th>Cliente y documento</th><th>Vendedor y zona</th><th>Estado</th><th>Total</th><th>Revisado</th><th>Elaborado</th><th>Acciones</th></tr></thead><tbody>${ordenes.map(filaPedido).join('')}</tbody></table></div>`
        : sinOrdenes(filtros);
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
      if ($('mensajePV').textContent === 'Consultando órdenes…') mensaje(r.advertencia || '');
      // Reutiliza únicamente un listado completo y sin filtros de la sesión actual.
      if (!offset && r.total === ordenes.length && !filtros.desde && !filtros.hasta && !filtros.buscar &&
          !filtros.asesor && !filtros.visita && !filtros.programada && !filtros.diaPedido && !filtros.estado) return ordenes;
    } catch (e) {
      if (seq === consulta) mensaje(e.message);
    }
  }
  function visitaNota(o, enEditor = false) {
    const dia = datos(o).diaVisita;
    const ayuda = enEditor && o.asignacion && !Visitas.leer(dia)?.length
      ? '<small class="pv-origen">Revisa la columna H en Maestro de clientes y confirma que el archivo esté activo.</small>' : '';
    const cita = Visitas.cita(o);
    return 'Día de visita: ' + chipDia(dia, o.visitaDesdeMaestro) + ayuda +
      (cita ? '<br><strong>Visita programada: ' + esc(cita.texto) + '</strong>' : '');
  }
  function ver(o) {
    const a = datos(o),
      c = o.cliente;
    $('detallePV').innerHTML = `<h2>Orden ${esc(o.numero)}</h2><dl class="pv-datos">
      <dt>Fecha</dt><dd>${esc(fecha(o.registrado_en))}</dd><dt>Estado</dt><dd>${esc(o.situacion)} · revisión ${o.version}</dd>
      <dt>Factura</dt><dd>${esc(o.numeroFactura || 'Pendiente')}</dd><dt>Cliente</dt><dd>${esc(c.nombre)}</dd><dt>Documento</dt><dd>${esc(a.documento || 'Sin vincular')}</dd><dt>Código</dt><dd>${esc(a.codigo || '—')}</dd>
      <dt>Vendedor de la factura</dt><dd>${esc(a.asesor || 'Sin vincular')}</dd><dt>Zona</dt><dd>${esc(a.zona || '—')}</dd>
      ${VJ.textoSector(a.sector) ? `<dt>Sector</dt><dd>${esc(VJ.textoSector(a.sector))}</dd>` : ''}
      ${[
        ['Teléfono', c.telefono],
        ['Dirección', c.direccion]
      ]
        .filter((x) => x[1])
        .map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`)
        .join('')}
      <dt>Nota del pedido</dt><dd class="nota-pedido">${visitaNota(o)}${c.nota ? '<br>' + esc(c.nota).replace(/\n/g, '<br>') : ''}</dd></dl>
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
      <div class="campo"><strong>Nota del pedido</strong><div class="nota-pedido">${visitaNota(o, true)}</div>
        <label for="notaPV">Observaciones</label><textarea id="notaPV" maxlength="500"></textarea></div>
      <label class="campo"><span>Motivo del cambio o anulación</span><input id="motivoPV" maxlength="300" required></label>
      <button class="btn btn-primario" type="submit">Guardar modificación</button><button class="btn pv-anular" type="button" id="anularPV">Anular orden</button></form>`
    );
    $('notaPV').value = o.cliente.nota || '';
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
      productos = VJ.normalizarInventario(await r.json()).productos.filter(p => !p.oculto);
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
      mesStats = '';
      mesCargado = '';
      panel(false);
      await listar();
      mensaje('Orden ' + r.orden.situacion.toLowerCase() + ' · revisión ' + r.orden.version + '.');
    } catch (e) {
      mensaje(e.message);
    } finally {
      botones.forEach((b) => (b.disabled = false));
    }
  }
  function rangoMes({ y, m }) {
    const fin = new Date(Date.UTC(y, m, 0)).getUTCDate(), mm = String(m).padStart(2, '0');
    return { desde: `${y}-${mm}-01`, hasta: `${y}-${mm}-${String(fin).padStart(2, '0')}`, fin };
  }
  function nombreMes({ y, m }) {
    return new Intl.DateTimeFormat('es-VE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, 15)));
  }
  const claveAnalitica = () => `${mes.y}-${mes.m}|${normDia(asesorSel)}`;
  function colorVisita() {
    const v = $('visitaPV').value;
    $('rangoPV').textContent = v && v !== 'Sin asignar'
      ? 'Desde y Hasta filtran la visita programada. Para ver una sola fecha, coloca el mismo día en ambos campos.'
      : 'Desde y Hasta filtran la fecha del pedido. Elige un día de visita para ver la ruta programada.';
    if (!v || v === 'Programadas') { delete $('visitaPV').dataset.dia; $('visitaPV').className = ''; return; }
    const n = numVisita(v);
    $('visitaPV').dataset.dia = String(n);
    $('visitaPV').className = 'dia-' + n;
  }
  function renderVendedores() {
    $('mesLateralPV').textContent = nombreMes(mes);
    $('filtroVendedoresPV').closest('.pv-buscar-vendedor').hidden = !inventario;
    if (!inventario) {
      const n = $('cuentaPV').textContent || 'Mi cuenta', s = statsAsesores.values().next().value || { pedidos: 0, clientes: 0, centavos: 0 };
      $('vendedoresPV').innerHTML = `<li><button type="button" class="pv-vendedor" aria-pressed="true" disabled><span class="pv-avatar">${esc(iniciales(n))}</span><b>${esc(n)}</b><small>${dinero(s.centavos / 100)} · ${s.pedidos} ped · ${s.clientes} cl</small><i style="--w:100%"></i></button></li>`;
      return;
    }
    const q = normDia($('filtroVendedoresPV').value), mapa = new Map();
    for (const n of nombresAsesores) mapa.set(normDia(n), { asesor: n, pedidos: 0, clientes: 0, centavos: 0 });
    for (const [k, s] of statsAsesores) mapa.set(k, s);
    const lista = [...mapa.values()]
      .filter((a) => !q || normDia(a.asesor).includes(q))
      .sort((a, b) => b.centavos - a.centavos || b.pedidos - a.pedidos || a.asesor.localeCompare(b.asesor));
    const maxC = Math.max(1, ...lista.map((a) => a.centavos));
    const todos = `<li><button type="button" class="pv-vendedor" data-todos="1" data-asesor="" aria-pressed="${!asesorSel}"><span class="pv-avatar">ALL</span><b>Todos los vendedores</b><small>${dinero(totalesMes.centavos / 100)} · ${totalesMes.pedidos} ped · ${totalesMes.clientes} cl</small><i style="--w:100%"></i></button></li>`;
    const items = lista.map((a) => {
      const activo = normDia(asesorSel) === normDia(a.asesor), pct = a.centavos ? Math.max(4, Math.round((a.centavos * 100) / maxC)) : 0;
      return `<li><button type="button" class="pv-vendedor" data-asesor="${esc(a.asesor)}" aria-pressed="${activo}"><span class="pv-avatar">${esc(iniciales(a.asesor))}</span><b>${esc(a.asesor)}</b><small>${dinero(a.centavos / 100)} · ${a.pedidos} ped · ${a.clientes} cl</small><i style="--w:${pct}%"></i></button></li>`;
    }).join('');
    $('vendedoresPV').innerHTML = (!q ? todos : '') + (items || '<li><small>Sin vendedores coincidentes.</small></li>');
  }
  function renderAnalitica(data) {
    const { desde, fin } = rangoMes(mes), hoy = hoyCaracas(), t = data.totales;
    $('mesPV').textContent = nombreMes(mes);
    renderVisitas(data);
    $('notaCalendarioPV').textContent = verAgenda
      ? 'Elige una fecha para ver sus pedidos programados. Los indicadores y gráficos de ventas se mantienen por fecha de registro.'
      : 'Elige una fecha para ver los pedidos registrados ese día.';
    $('asesorActivoPV').textContent = asesorSel || (inventario ? 'Todos los vendedores' : $('cuentaPV').textContent);
    $('leyendaPV').innerHTML = DIAS.map((d, i) => `<span class="pv-dia dia-${i + 1}">${esc(d)}</span>`).join('');
    const diasActivos = data.dias.filter((d) => d.pedidos > 0).length;
    const promPed = t.pedidos ? dinero(t.centavos / 100 / t.pedidos) : '$0,00';
    const promDia = diasActivos ? dinero(t.centavos / 100 / diasActivos) : '$0,00';
    const pedPorCl = t.clientes ? (t.pedidos / t.clientes).toFixed(1) + ' ped./cliente' : 'Sin registros';
    $('kpisPV').innerHTML = [
      ['Monto del mes', dinero(t.centavos / 100), t.pedidos ? `Prom. ${promPed} / pedido` : 'Sin ventas'],
      ['Toma de pedidos', t.pedidos.toLocaleString('es-VE'), t.anulados ? `${t.anulados} anulado(s)` : 'Vigentes del mes'],
      ['Clientes atendidos', t.clientes.toLocaleString('es-VE'), pedPorCl],
      ['Días con movimiento', `${diasActivos} / ${fin}`, diasActivos ? `Prom. ${promDia} / día` : 'Sin actividad']
    ].map(([et, v, sub], i) => `<article class="pv-kpi" style="--i:${i}"><span>${et}</span><b>${v}</b><small>${esc(sub)}</small></article>`).join('');
    const porDia = new Map(data.dias.map((d) => [d.dia, d]));
    const maxDia = Math.max(0, ...data.dias.map((d) => d.centavos));
    const cabecera = DIAS_CORTOS.map((d, i) => `<div class="pv-cal-dsem dia-${i + 1}">${d}</div>`);
    const huecos = Array.from({ length: numFecha(desde) - 1 }, (_, i) => `<div class="pv-cal-dia vacio dia-${i + 1}" aria-hidden="true"></div>`);
    const mm = String(mes.m).padStart(2, '0');
    const celdas = Array.from({ length: fin }, (_, i) => {
      const n = i + 1, iso = `${mes.y}-${mm}-${String(n).padStart(2, '0')}`, ds = numFecha(iso);
      const info = porDia.get(iso) || { pedidos: 0, clientes: 0, centavos: 0, anulados: 0 };
      if (verAgenda) {
        const cantidad = Number(data.agenda[iso] || 0);
        const texto = cantidad + (cantidad === 1 ? ' pedido' : ' pedidos');
        return `<button type="button" class="pv-cal-dia dia-${ds}${iso === hoy ? ' hoy' : ''}" data-fecha="${iso}" data-programada="${DIAS[ds-1]}" style="--calor:0;--i:${n}" aria-label="${iso}, ${texto} para visita"><span class="num">${n}</span><span class="monto">${cantidad || '—'}</span><span class="det">${cantidad === 1 ? 'pedido' : 'pedidos'}</span></button>`;
      }
      const calor = maxDia ? (info.centavos / maxDia).toFixed(3) : '0';
      const cuerpo = info.pedidos
        ? `<span class="monto">${esc(montoCorto(info.centavos))}</span><span class="det">${info.pedidos} ped · ${info.clientes} cl</span>`
        : `<span class="sin">${info.anulados ? info.anulados + ' anul.' : '—'}</span>`;
      return `<button type="button" class="pv-cal-dia dia-${ds}${iso === hoy ? ' hoy' : ''}" data-fecha="${iso}" style="--calor:${calor};--i:${n}" aria-label="${iso}: ${info.pedidos} pedidos, ${info.clientes} clientes, ${dinero(info.centavos / 100)}"><span class="num">${n}</span>${cuerpo}</button>`;
    });
    $('calendarioPV').innerHTML = [...cabecera, ...huecos, ...celdas].join('');
    const sem = Array.from({ length: 7 }, () => ({ centavos: 0, pedidos: 0, clientesDia: 0 }));
    for (const d of data.dias) {
      const s = sem[numFecha(d.dia) - 1];
      s.centavos += d.centavos;
      s.pedidos += d.pedidos;
      s.clientesDia += d.clientes;
    }
    const maxSC = Math.max(1, ...sem.map((s) => s.centavos)), maxSP = Math.max(1, ...sem.map((s) => s.pedidos));
    $('semanaPV').innerHTML = sem.map((s, i) => `<div class="pv-barra dia-${i + 1}"><span>${DIAS[i]}</span><div class="pv-barra-v"><i style="--w:${s.centavos ? Math.max(2, Math.round((s.centavos * 100) / maxSC)) : 0}%"></i></div><b>${esc(dinero(s.centavos / 100))}</b></div>`).join('');
    $('semanaClPV').innerHTML = sem.map((s, i) => `<div class="pv-barra dia-${i + 1}"><span>${DIAS[i]}</span><div class="pv-barra-v"><i style="--w:${s.pedidos ? Math.max(2, Math.round((s.pedidos * 100) / maxSP)) : 0}%"></i></div><b>${s.clientesDia} cl · ${s.pedidos} ped</b></div>`).join('');
    renderVendedores();
  }
  async function cargarAnalitica(inicio) {
    if (!token) return;
    const mismaVista = mesCargado === claveAnalitica();
    if (!mismaVista) {
      for (const id of ['diasVisitaPV','calendarioPV','kpisPV','semanaPV','semanaClPV','leyendaPV'])
        $(id).replaceChildren();
      $('mesPV').textContent = nombreMes(mes);
    }
    $('estadoAgendaPV').hidden = true;
    $('estadoAgendaPV').replaceChildren();
    $('calendarioPV').inert = $('diasVisitaPV').inert = true;
    $('titVisitasPV').setAttribute('aria-pressed',String(verAgenda));
    $('calRegistroPV').setAttribute('aria-pressed',String(!verAgenda));
    $('calVisitaPV').setAttribute('aria-pressed',String(verAgenda));
    $('notaCalendarioPV').textContent = verAgenda ? 'Cargando visitas programadas…' : 'Cargando pedidos…';
    $('notaVisitasPV').textContent = 'Consultando visitas del mes…';
    const seq = ++consultaAnalitica, clave = `${mes.y}-${mes.m}`, { desde, hasta } = rangoMes(mes);
    const seleccionMes = claveAnalitica();
    const vigente = () => seq === consultaAnalitica && seleccionMes === claveAnalitica();
    try {
      const pVista = api('analitica', { desde, hasta, ...(inventario && asesorSel ? { asesor: asesorSel } : {}) });
      const pGlobal = inventario && asesorSel && mesStats !== clave ? api('analitica', { desde, hasta }) : null;
      const [vistaData, globalData] = await Promise.all([pVista, pGlobal]);
      if (!vigente()) return;
      visitasEnServidor = Array.isArray(vistaData.visitas) && vistaData.visitas.length === 8;
      agendaEnServidor = !!vistaData.agenda;
      if (verAgenda && !agendaEnServidor) {
        $('notaVisitasPV').textContent = 'Calculando las visitas con los pedidos y el maestro de clientes…';
        const f = {desde, hasta, asesor: inventario ? asesorSel : '', visita:'', buscar:'', estado:'', diaPedido:0, programada:true, resumen:true, offset:0};
        const resumen = await consultarOrdenes(f, vigente);
        if (!resumen || !vigente()) return;
        Object.assign(vistaData, resumen);
      } else if (verAgenda && vistaData.visitas?.[0] > 0) {
        // El resumen del servidor no contiene datos de clientes. Solo al abrir
        // la agenda se consulta la primera página de pendientes del mismo rol.
        try {
          const r = await api('listar', {desde, hasta, asesor: inventario ? asesorSel : '', visita:'Sin asignar', offset:0});
          if (!vigente()) return;
          vistaData.pendientes = resumenVisitas(r.ordenes,desde,hasta).pendientes;
        } catch {
          if (!vigente()) return;
          vistaData.advertencia = 'No se pudo cargar la vista previa. Pulsa «Ver sin asignar» para consultar los pedidos.';
        }
      } else if (!agendaEnServidor && inicio && !asesorSel) {
        const lista = await inicio;
        if (!vigente()) return;
        if (lista) Object.assign(vistaData, resumenVisitas(lista,desde,hasta), {provisional:true});
      }
      const baseStats = globalData || (!asesorSel ? vistaData : null);
      if (baseStats) {
        statsAsesores = new Map(baseStats.asesores.map((a) => [normDia(a.asesor), a]));
        totalesMes = baseStats.totales;
        mesStats = clave;
      } else if (!inventario) {
        statsAsesores = new Map(vistaData.asesores.map((a) => [normDia(a.asesor), a]));
        totalesMes = vistaData.totales;
      }
      mesCargado = claveAnalitica();
      renderAnalitica(vistaData);
    } catch (err) {
      if (vigente()) {
        const aviso = $('estadoAgendaPV');
        aviso.hidden = false;
        aviso.classList.add('pv-pendiente');
        const error = err.message === 'Operación desconocida.'
          ? 'Actualiza Pedidos.gs en Google Apps Script para activar el calendario y la analítica.' : err.message;
        aviso.innerHTML = '<strong>No se pudo consultar el mes.</strong><p>' + esc(error) + '</p>' +
          '<button class="btn" data-visita="">Ver pedidos del mes</button>';
        $('notaVisitasPV').textContent = 'Pulsa «Actualizar visitas» para reintentar.';
        $('notaCalendarioPV').textContent = mismaVista ? 'Se conserva el último calendario consultado.' : '';
        mesCargado = '';
      }
    } finally {
      if (seq === consultaAnalitica) $('calendarioPV').inert = $('diasVisitaPV').inert = false;
    }
  }
  function abrirPanel(cuenta) {
    admin = cuenta?.rol === 'admin';
    inventario = admin || cuenta?.rol === 'inventario';
    $('estadosPV').hidden = !cuenta;
    $('accesoGithubPV').hidden = !inventario;
    $('verAnalitica').hidden = !cuenta;
    $('lateralPV').hidden = !cuenta;
    $('clavePV').value = '';
    $('credencialPV').value = '';
    $('asesorPV').value = '';
    asesorSel = '';
    $('accesoPV').hidden = true;
    $('trabajoPV').hidden = false;
    $('cuentaPV').textContent = cuenta?.nombre || 'Acceso general';
    $('verGestion').hidden = !admin;
    $('filtroAsesor').hidden = !inventario;
    $('identificacionPV').hidden = Boolean(cuenta);
    $('credencialPV').disabled = Boolean(cuenta);
    $('paginacionPV').hidden = true;
    panel(cuenta ? 'analitica' : 'listado');
    if (cuenta) renderVendedores();
    else {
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
      const esGeneral = entrada && await VJ.esClaveAcceso(clave);
      if (esGeneral && !VJ.urlConector()) {
        if (intento === consulta) abrirPanel(null);
        return;
      }
      if (!clave || clave.length < 6 || clave.length > 128) {
        if (esGeneral) { if (intento === consulta) abrirPanel(null); return; }
        throw new Error(entrada ? 'Clave de entrada incorrecta.' : 'Introduce el acceso privado emitido para tu cuenta.');
      }
      let cuenta;
      try {
        cuenta = await VJ.conector('pv.sesion', { token: clave }, 65000);
      } catch (e) {
        if (esGeneral && /Acceso privado no válido/i.test(e.message)) {
          if (intento === consulta) abrirPanel(null);
          return;
        }
        throw e;
      }
      if (intento !== consulta) return;
      token = clave;
      abrirPanel(cuenta);
      if (inventario) {
        VJ.conector('pv.asesores', {}, 65000).then((r) => {
          if (intento !== consulta) return;
          nombresAsesores = r.asesores || [];
          renderVendedores();
        }).catch(() => {});
      }
      const inicio = listar();
      await Promise.all([cargarAnalitica(inicio), inicio]);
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
  $('verAnalitica').onclick = () => { panel('analitica'); if (mesCargado !== claveAnalitica()) cargarAnalitica(); };
  $('verListado').onclick = () => panel('listado');
  $('verGestion').onclick = () => panel('gestion');
  const moverMes = (delta) => {
    const f = new Date(Date.UTC(mes.y, mes.m - 1 + delta, 15));
    mes = { y: f.getUTCFullYear(), m: f.getUTCMonth() + 1 };
    return cargarAnalitica();
  };
  $('calRegistroPV').onclick = () => { verAgenda = false; return cargarAnalitica(); };
  $('titVisitasPV').onclick = $('actualizarAgendaPV').onclick = $('calVisitaPV').onclick = () => {
    verAgenda = true;
    return cargarAnalitica();
  };
  document.addEventListener('maestroActivado', () => {
    if (!token) return;
    mesCargado = mesStats = '';
    verAgenda = true;
    cargarAnalitica();
    listar();
  });
  $('mesAntPV').onclick = () => moverMes(-1);
  $('mesSigPV').onclick = () => moverMes(1);
  $('hoyPV').onclick = () => { mes = mesDe(new Date()); cargarAnalitica(); };
  $('filtroVendedoresPV').oninput = renderVendedores;
  $('vendedoresPV').onclick = (e) => {
    const b = e.target.closest('[data-asesor]');
    if (!b || !inventario) return;
    asesorSel = b.dataset.asesor;
    $('asesorPV').value = asesorSel;
    renderVendedores();
    if (vista === 'analitica') cargarAnalitica();
    else { offset = 0; listar(); }
  };
  $('estadoAgendaPV').onclick = $('diasVisitaPV').onclick = e => {
    if (!token) return;
    if (e.target.closest('[data-siguiente]')) {
      verAgenda = true;
      return moverMes(1);
    }
    if (e.target.closest('[data-maestro]') && inventario && window.frameElement) {
      window.frameElement.ownerDocument.querySelector('button[data-tab="maestro"]')?.click();
      return;
    }
    const b = e.target.closest('[data-visita]');
    if (!b) return;
    const { desde, hasta } = rangoMes(mes);
    $('desdePV').value = desde;
    $('hastaPV').value = hasta;
    $('buscarPV').value = '';
    $('diaPedidoPV').value = '';
    $('visitaPV').value = b.dataset.visita;
    if (inventario) $('asesorPV').value = asesorSel;
    colorVisita();
    elegirEstado('');
    offset = 0;
    panel('listado');
    $('visitaPV').focus();
    $('listadoPV').scrollIntoView({block:'start'});
    return listar();
  };
  $('calendarioPV').onclick = (e) => {
    const b = e.target.closest('[data-fecha]');
    if (!b) return;
    $('visitaPV').value = b.dataset.programada || '';
    $('diaPedidoPV').value = '';
    $('buscarPV').value = '';
    elegirEstado('');
    colorVisita();
    $('desdePV').value = b.dataset.fecha;
    $('hastaPV').value = b.dataset.fecha;
    if (inventario) $('asesorPV').value = asesorSel;
    offset = 0;
    panel('listado');
    $('listadoPV').scrollIntoView({block:'start'});
    return listar();
  };
  $('filtrosPV').onsubmit = (e) => {
    e.preventDefault();
    offset = 0;
    if (!token) return entrar(e);
    if (inventario) {
      asesorSel = $('asesorPV').value.trim();
      renderVendedores();
    }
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
  const buscar = VJ.debounce(() => {
    offset = 0;
    if (inventario) {
      asesorSel = $('asesorPV').value.trim();
      renderVendedores();
    }
    listar();
  }, 350);
  $('buscarPV').oninput = buscar;
  $('asesorPV').oninput = buscar;
  function elegirDia(visita, pedido) {
    $('visitaPV').value = visita;
    $('diaPedidoPV').value = pedido;
    colorVisita();
    offset = 0;
    return listar();
  }
  $('visitaPV').onchange = () => elegirDia($('visitaPV').value, '');
  $('diaPedidoPV').onchange = () => elegirDia('', $('diaPedidoPV').value);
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
    if (b.hasAttribute('data-dia-pedido')) return elegirDia('', b.dataset.diaPedido);
    if (b.hasAttribute('data-sin-visita')) return elegirDia('Sin asignar', '');
    if (b.hasAttribute('data-todos-dias')) return elegirDia('', '');
    if (b.hasAttribute('data-limpiar-filtros')) {
      for (const id of ['desdePV','hastaPV','buscarPV','asesorPV']) $(id).value = '';
      asesorSel = '';
      elegirEstado('');
      renderVendedores();
      return elegirDia('', '');
    }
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
      mesStats = '';
      mesCargado = '';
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
