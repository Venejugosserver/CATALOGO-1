/* Pedidos vendedores. Instalar en el mismo proyecto V8 que conector.gs. */
const PV_ORDENES = 'PV_Ordenes';
const PV_COLUMNAS = ['id', 'fecha de venta', 'versión', 'índice asesor', 'número', 'contenido cifrado'];
const pvProps = () => PropertiesService.getScriptProperties();
function pvLibro() {
  const id = pvProps().getProperty('PV_HOJA_ID');
  const libro = id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
  if (!libro) pvFalla('Configura PV_HOJA_ID en las propiedades del conector.');
  return libro;
}
const pvDia = (fecha) => Utilities.formatDate(new Date(fecha), 'America/Caracas', 'yyyy-MM-dd');
const pvHex = (bytes) => Array.from(bytes, (b) => (b & 255).toString(16).padStart(2, '0')).join('');
const pvUtf = (texto) => new Uint8Array(Utilities.newBlob(texto).getBytes());
const pvSigned = (bytes) => Array.from(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
const pvTexto = (x, n) =>
  String(x == null ? '' : x)
    .trim()
    .slice(0, n);
const pvNorm = (x) =>
  String(x || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toUpperCase();
const pvDoc = (x) => pvNorm(x).replace(/[.\s-]/g, '');
const pvCodigo = (x) => pvTexto(x, 100).toUpperCase();
function pvFalla(m) {
  throw new Error(m);
}
let pvLlaveActual;
function pvLlave() {
  if (pvLlaveActual) return pvLlaveActual;
  const raw = pvProps().getProperty('PV_LLAVE');
  if (!/^[0-9a-f]{64}$/i.test(raw || ''))
    pvFalla('Falta configurar la llave de cifrado en el servidor.');
  return (pvLlaveActual = new Uint8Array(raw.match(/../g).map((x) => parseInt(x, 16))));
}
function pvIndice(tipo, dato) {
  return pvHex(Utilities.computeHmacSha256Signature(tipo + '|' + dato, pvHex(pvLlave())));
}
function pvSellar(obj, contexto) {
  const nonce = new Uint8Array(
    Utilities.getUuid()
      .replace(/-/g, '')
      .slice(-24)
      .match(/../g)
      .map((x) => parseInt(x, 16))
  );
  const cifrado = PvAES.gcmsiv(pvLlave(), nonce, pvUtf(contexto)).encrypt(pvUtf(JSON.stringify(obj)));
  return Utilities.base64Encode(pvSigned(nonce)) + '.' + Utilities.base64Encode(pvSigned(cifrado));
}
function pvAbrir(valor, contexto) {
  const partes = valor.split('.').map((x) => new Uint8Array(Utilities.base64Decode(x)));
  const bytes = PvAES.gcmsiv(pvLlave(), partes[0], pvUtf(contexto)).decrypt(partes[1]);
  return JSON.parse(Utilities.newBlob(pvSigned(bytes)).getDataAsString('UTF-8'));
}
function pvLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    return fn();
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}
function pvSesion(token, admin) {
  if (!/^[a-f0-9]{64}$/i.test(token || '')) pvFalla('Acceso privado no válido.');
  const prop = pvProps(),
    general = prop.getProperty('PV_ADMIN');
  if (general && pvIndice('acceso', general) === pvIndice('acceso', token))
    return { rol: 'admin', nombre: 'Administración' };
  const inventario = prop.getProperty('PV_INVENTARIO');
  if (!admin && inventario && pvIndice('acceso', inventario) === pvIndice('acceso', token))
    return { rol: 'inventario', nombre: 'Inventario' };
  const id = pvIndice('cuenta', token),
    cuenta = prop.getProperty('PV_V_' + id);
  if (admin || !cuenta) pvFalla('Acceso privado no válido para esta operación.');
  return pvAbrir(cuenta, id);
}
function pvMaestroActivo() {
  const nombre = pvProps().getProperty('PV_MAESTRO');
  const hoja = nombre && pvLibro().getSheetByName(nombre);
  if (!hoja) pvFalla('Administración debe cargar el maestro de clientes.');
  return hoja;
}
// El RIF de una persona natural puede incluir ceros a la izquierda y dígito verificador.
function pvDocumentos(valor) {
  const doc = pvDoc(valor), opciones = new Set([doc]);
  const cedula = /^([VE]?)([0-9]{5,8})$/.exec(doc);
  if (!cedula) return [doc];
  const numero = cedula[2].padStart(8, '0');
  for (const prefijo of cedula[1] ? [cedula[1]] : ['V', 'E']) {
    opciones.add(prefijo + cedula[2]);
    opciones.add(prefijo + numero);
    const digitos = (prefijo === 'V' ? '1' : '2') + numero;
    const suma = [4,3,2,7,6,5,4,3,2].reduce((n, peso, i) => n + peso * Number(digitos[i]), 0);
    const dv = 11 - suma % 11;
    opciones.add(prefijo + numero + (dv < 10 ? dv : 0));
  }
  return [...opciones];
}
function pvIndiceClientes() {
  const hoja = pvMaestroActivo();
  const indices = hoja.getRange(2, 1, hoja.getLastRow() - 1, 1);
  return documento => {
    const clave = pvIndice('documento', documento);
    const fila = indices.createTextFinder(clave).matchEntireCell(true).findNext();
    return fila && pvAbrir(hoja.getRange(fila.getRow(), 2).getValue(), 'cliente|' + clave);
  };
}
function pvClientePorRif(valor) {
  const rif = pvDoc(valor);
  if (!/^[A-Z][0-9]{8,10}[A-Z0-9]{0,3}$/.test(rif)) pvFalla('Escribe el RIF completo tal como figura en tu perfil.');
  const c = pvIndiceClientes()(rif);
  if (!c) pvFalla('No encontramos ese RIF en el maestro. Revisa el documento o contacta al vendedor de tu zona.');
  return c;
}
function pvConfirmacionRif(c) {
  return pvIndice('confirmar-asesor', JSON.stringify([c.documento, c.nombre, c.asesor]));
}
function pvBuscarCliente(documento, codigo) {
  const doc = pvDoc(documento),
    cod = pvCodigo(codigo);
  const error =
    'Verifica el documento y el código del perfil. Si necesitas un código, contacta al vendedor de tu zona.';
  if (!/^[A-Z0-9]{5,24}$/.test(doc) || !cod || cod === '0') pvFalla(error);
  const buscar = pvIndiceClientes();
  const c = buscar(doc);
  if (c && c.codigo === cod) return c;
  const alternativas = pvDocumentos(doc).slice(1);
  const coincidencias = alternativas.map(buscar)
    .filter(perfil => perfil && perfil.codigo === cod);
  if (coincidencias.length === 1) return coincidencias[0];
  pvFalla(error);
}
function pvAsesores() {
  const hoja = pvMaestroActivo(), total = hoja.getLastRow() - 1;
  const cantidad = Number(hoja.getRange(1, 4).getValue());
  if (cantidad > 0)
    return hoja.getRange(2, 3, cantidad, 1).getValues().map(([valor]) => pvAbrir(valor, 'asesor-maestro'));
  // Compatibilidad con un maestro importado antes de guardar el directorio.
  const nombres = new Map();
  for (const [indice, valor] of hoja.getRange(2, 1, total, 2).getValues()) {
    const { asesor } = pvAbrir(valor, 'cliente|' + indice);
    nombres.set(pvNorm(asesor), asesor);
  }
  const lista = Array.from(nombres.values()).sort();
  pvGuardarDirectorio(hoja, lista);
  return lista;
}
function pvGuardarDirectorio(hoja, lista) {
  hoja.getRange(2, 3, lista.length, 1).setValues(lista.map(n => [pvSellar(n, 'asesor-maestro')]));
  hoja.getRange(1, 4).setValues([[lista.length]]);
}
function pvPerfilElegido(d) {
  const cliente = pvBuscarCliente(d.documento, d.codigo);
  if (pvNorm(d.asesor) !== pvNorm(cliente.asesor))
    pvFalla('Revisa el vendedor elegido, el documento y el código del cliente.');
  return cliente;
}
function pvImportar(filas) {
  if (!Array.isArray(filas) || !filas.length || filas.length > 20000)
    pvFalla('El archivo debe contener entre 1 y 20.000 perfiles.');
  const vistos = new Set(), asesores = new Map();
  let sinCodigo = 0;
  const valores = filas.map((fila, i) => {
    const c = {
      documento: pvDoc(fila.documento),
      codigo: pvCodigo(fila.codigo),
      nombre: pvTexto(fila.nombre, 180),
      zona: pvTexto(fila.zona, 100),
      asesor: pvTexto(fila.asesor, 100),
      diaVisita: pvNorm(pvTexto(fila.diaVisita, 80))
    };
    if (
      !/^[A-Z0-9]{5,24}$/.test(c.documento) ||
      !c.nombre ||
      !c.zona ||
      !c.asesor ||
      vistos.has(c.documento)
    )
      pvFalla('Perfil incompleto o documento repetido en el registro ' + (i + 1) + '.');
    vistos.add(c.documento);
    asesores.set(pvNorm(c.asesor), c.asesor);
    if (!c.codigo || c.codigo === '0') sinCodigo++;
    const idx = pvIndice('documento', c.documento);
    return [idx, pvSellar(c, 'cliente|' + idx)];
  });
  return pvLock(() => {
    const libro = pvLibro(),
      prop = pvProps(),
      anterior = prop.getProperty('PV_MAESTRO');
    const nombre = 'PV_M_' + Utilities.getUuid().slice(0, 13),
      hoja = libro.insertSheet(nombre);
    try {
      if (hoja.getMaxRows() < valores.length + 1)
        hoja.insertRowsAfter(hoja.getMaxRows(), valores.length + 1 - hoja.getMaxRows());
      hoja
        .getRange(1, 1, valores.length + 1, 2)
        .setValues([['índice documento', 'perfil cifrado'], ...valores]);
      pvGuardarDirectorio(hoja, Array.from(asesores.values()).sort());
      SpreadsheetApp.flush();
      prop.setProperty('PV_MAESTRO', nombre);
    } catch (e) {
      libro.deleteSheet(hoja);
      throw e;
    }
    const vieja = anterior && libro.getSheetByName(anterior);
    if (vieja) libro.deleteSheet(vieja);
    return { total: valores.length, sinCodigo };
  });
}
function pvHoja() {
  const libro = pvLibro(),
    existente = libro.getSheetByName(PV_ORDENES);
  if (existente) return existente;
  const h = libro.insertSheet(PV_ORDENES);
  h.appendRow(PV_COLUMNAS);
  return h;
}
// La última revisión de cada id es la vigente. Cada evento se confirma con una sola escritura.
function pvIndiceOrdenes(h) {
  const mapa = new Map();
  if (!h || h.getLastRow() < 2) return mapa;
  h.getRange(2, 1, h.getLastRow() - 1, 5)
    .getValues()
    .forEach((r, i) => {
      mapa.set(r[0], {
        id: r[0],
        dia: String(r[1]).slice(1, 11),
        fecha: String(r[1]).slice(12),
        version: r[2],
        asesor: r[3],
        numero: r[4],
        fila: i + 2
      });
    });
  return mapa;
}
function pvContexto(o) {
  return [o.id, o.numero, o.version, o.dia, o.asesor].join('|');
}
function pvLeer(h, ref) {
  const txt = h
    .getRange(ref.fila, 6, 1, h.getLastColumn() - 5)
    .getValues()[0]
    .join('');
  return pvAbrir(txt, pvContexto(ref));
}
function pvEscribir(h, o) {
  const asesor = pvIndice('asesor', pvNorm(o.asignacion && o.asignacion.asesor));
  const cifrado = pvSellar(o, pvContexto({ ...o, asesor }));
  const fila = [
    o.id,
    'D' + o.dia + '|' + o.registrado_en,
    o.version,
    asesor,
    o.numero,
    ...cifrado.match(/.{1,30000}/g)
  ];
  if (h.getMaxColumns() < fila.length)
    h.insertColumnsAfter(h.getMaxColumns(), fila.length - h.getMaxColumns());
  h.appendRow(fila);
}
function pvListar(d, cuenta) {
  const h = pvLibro().getSheetByName(PV_ORDENES);
  const desde = d.desde || '',
    hasta = d.hasta || '';
  if (
    [desde, hasta].some((x) => x && !/^\d{4}-\d\d-\d\d$/.test(x)) ||
    (desde && hasta && desde > hasta)
  )
    pvFalla('Revisa el intervalo de fechas.');
  const asesor = cuenta.rol === 'vendedor' ? cuenta.nombre : pvTexto(d.asesor, 100);
  const idx = asesor && pvIndice('asesor', pvNorm(asesor));
  const refs = [...pvIndiceOrdenes(h).values()]
    .filter(
      (r) => (!desde || r.dia >= desde) && (!hasta || r.dia <= hasta) && (!idx || r.asesor === idx)
    )
    .sort(
      (a, b) =>
        b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero) || b.id.localeCompare(a.id)
    );
  const offset = Math.max(0, Math.floor(Number(d.offset) || 0));
  const ordenes = [], dias = new Map(), busqueda = pvNorm(pvTexto(d.buscar, 150));
  const visita = pvNorm(d.visita), estado = d.estado || '';
  // Lee por bloques. Solo se descifran las revisiones vigentes del alcance autorizado.
  const bloques = new Map(), bloquesDe = 100;
  for (const ref of refs) {
    const inicio = 2 + Math.floor((ref.fila - 2) / bloquesDe) * bloquesDe;
    if (!bloques.has(inicio)) bloques.set(inicio, []);
    bloques.get(inicio).push(ref);
  }
  const resultados = new Set(), ultimaFila = h ? h.getLastRow() : 0, ancho = h ? h.getLastColumn() - 5 : 0;
  for (const [inicio, grupo] of bloques) {
    const filas = h.getRange(inicio, 6, Math.min(bloquesDe, ultimaFila - inicio + 1), ancho).getValues();
    for (const ref of grupo) {
      const o = pvAbrir(filas[ref.fila - inicio].join(''), pvContexto(ref));
      const a = o.asignacion || {}, diaVisita = a.diaVisita || 'SIN ASIGNAR';
      if ((visita && pvNorm(diaVisita) !== visita) || (estado && estado !== pvEstadoInventario(o))) continue;
      const campos = [o.numero, o.numeroFactura, o.cliente.nombre, a.documento, a.codigo, a.asesor, a.zona, diaVisita];
      if (busqueda && !campos.some(x => pvNorm(x).includes(busqueda)) &&
          !(pvDoc(busqueda) && pvDoc(a.documento).includes(pvDoc(busqueda)))) continue;
      const resumen = dias.get(o.dia) || { dia: o.dia, cantidad: 0, centavos: 0 };
      if (o.situacion !== 'Anulada') {
        resumen.cantidad++;
        resumen.centavos += Math.round(o.totales.final * 100);
      }
      dias.set(o.dia, resumen);
      resultados.add(ref.id);
    }
  }
  const seleccion = refs.filter(r => resultados.has(r.id)).slice(offset, offset + 40);
  for (const ref of seleccion) ordenes.push(pvLeer(h, ref));
  return { ordenes, total: resultados.size, dias: Array.from(dias.values()).sort((a, b) => b.dia.localeCompare(a.dia)) };
}
function pvCatalogo() {
  const base = 'https://raw.githubusercontent.com/Venejugosserver/CATALOGO-1/main/';
  const archivos = ['precios.json', 'promociones.json', 'especiales.json'];
  const res = UrlFetchApp.fetchAll(archivos.map((x) => ({ url: base + x, muteHttpExceptions: true })));
  if (res.some((r) => r.getResponseCode() !== 200))
    pvFalla('No se pudo verificar el catálogo. Reintenta.');
  const [productos, promos, esp] = res.map((r) => JSON.parse(r.getContentText()));
  const hoy = pvDia(Date.now()),
    indice = new Map();
  for (const p of [...promos, ...esp.map((e) => ({ ...e, productos: [e.producto] }))]) {
    if (p.activo === false || (p.desde && hoy < p.desde) || (p.hasta && hoy > p.hasta)) continue;
    for (const id of p.productos || [])
      indice.set(id, Math.max(indice.get(id) || 0, Number(p.descuento) || 0));
  }
  return new Map(
    productos.map((p) => [
      p.id,
      { ...p, descCatalogo: Math.max(Number(p.descuento) || 0, indice.get(p.id) || 0) }
    ])
  );
}
function pvPct(x, max) {
  const n = Number(x || 0);
  if (!Number.isFinite(n) || n < 0 || n > max || Math.abs(n * 10 - Math.round(n * 10)) > 1e-7)
    pvFalla('Porcentaje de descuento no válido.');
  return n;
}
function pvLineas(lineas, catalogo, anteriores, tope) {
  if (!Array.isArray(lineas) || !lineas.length || lineas.length > 300)
    pvFalla('Agrega entre 1 y 300 productos.');
  const vistos = new Set(),
    prev = new Map((anteriores || []).map((l) => [l.id, l]));
  return lineas.map((l) => {
    const id = Number(l.id),
      q = Number(l.q),
      anterior = prev.get(id),
      p = catalogo.get(id);
    if (vistos.has(id) || !Number.isInteger(q) || q < 1 || q > 1000000)
      pvFalla('Cantidad o producto repetido no válido.');
    vistos.add(id);
    if ((!anterior || q > anterior.q) && (!p || !(p.precio > 0) || q > p.stock))
      pvFalla('Stock o precio pendiente para el producto ' + id + '.');
    if (anterior)
      return { ...anterior, q, totalLinea: (Math.round(anterior.precioFinal * 100) * q) / 100 };
    const precioBase = Number(p.precio),
      descCatalogo = pvPct(p.descCatalogo, 90),
      dv = pvPct(l.dv, tope);
    const catC = Math.round((Math.round(precioBase * 100) * (100 - descCatalogo)) / 100);
    const unitC = Math.round((catC * (100 - dv)) / 100);
    if (l.precioFinal != null && Math.round(Number(l.precioFinal) * 100) !== unitC)
      pvFalla('Cambió el precio de ' + p.producto + '. Recarga el catálogo antes de confirmar.');
    return {
      id,
      q,
      producto: p.producto,
      marca: p.marca || '',
      codigo: p.codigo || '',
      unidad: p.unidad || '',
      precioBase,
      descCatalogo,
      precioCatalogo: catC / 100,
      dv,
      precioFinal: unitC / 100,
      totalLinea: (q * unitC) / 100
    };
  });
}
function pvTotales(lineas, pct) {
  const suma = (k) => lineas.reduce((n, l) => n + Math.round(l[k] * 100) * l.q, 0);
  const base = suma('precioBase'),
    cat = suma('precioCatalogo'),
    neto = suma('precioFinal'),
    ped = Math.round((neto * pct) / 100),
    final = neto - ped;
  return {
    unidades: lineas.reduce((n, l) => n + l.q, 0),
    base: base / 100,
    ahorro: (base - cat) / 100,
    vendedor: (cat - neto) / 100,
    pedidoPct: pct,
    pedido: ped / 100,
    final: final / 100,
    descTotal: (base - final) / 100,
    descTotalPct: base ? Math.round(((base - final) * 1000) / base) / 10 : 0
  };
}
function pvDatosCliente(c) {
  c = c || {};
  return {
    nombre: pvTexto(c.nombre, 180),
    telefono: pvTexto(c.telefono, 40),
    direccion: pvTexto(c.direccion, 240),
    nota: pvTexto(c.nota, 500)
  };
}
function pvRegistrar(d) {
  const s = d.pedido || {},
    id = String(s.id || '');
  if (!/^[a-f0-9-]{36}$/i.test(id) || !Array.isArray(s.lineas))
    pvFalla('Solicitud de pedido no válida.');
  const porRif = d.accion === 'pv.registrarRif';
  if (porRif && (d.vendedorConfirmado !== true || !/^[a-f0-9]{64}$/.test(d.confirmacion || '')))
    pvFalla('Confirma el vendedor que aparece para este RIF.');
  return pvLock(() => {
    const h = pvHoja(),
      refs = pvIndiceOrdenes(h),
      existente = refs.get(id);
    // El UUID identifica el intento; un reintento recibe la confirmación original.
    if (existente) {
      const o = pvLeer(h, existente);
      if (
        !o.asignacion ||
        (porRif
          ? o.asignacion.documento !== pvDoc(d.documento) || o.confirmacionRif !== d.confirmacion
          : !pvDocumentos(d.documento).includes(o.asignacion.documento) || o.asignacion.codigo !== pvCodigo(d.codigo))
      )
        pvFalla('El intento ya pertenece a otro perfil.');
      return { orden: pvRecibo(o) };
    }
    let c;
    if (porRif) {
      c = pvClientePorRif(d.documento);
      if (pvConfirmacionRif(c) !== d.confirmacion)
        pvFalla('La asignación del maestro cambió. Busca el RIF de nuevo y confirma el vendedor actual.');
      if (!c.codigo || c.codigo === '0') pvFalla('Tu perfil está pendiente de activación. Contacta a tu vendedor.');
    } else {
      c = d.asesor !== undefined ? pvPerfilElegido(d) : pvBuscarCliente(d.documento, d.codigo);
    }
    let responsable = null,
      tope = 0;
    if (Number(s.descPedido) > 0 || s.lineas.some((l) => Number(l.dv) > 0)) {
      const a = pvSesion(d.token, false);
      if (a.rol !== 'admin' && (a.rol !== 'vendedor' || pvNorm(a.nombre) !== pvNorm(c.asesor)))
        pvFalla('El descuento debe autorizarlo el asesor asignado o administración.');
      responsable = { nombre: a.nombre };
      tope = a.rol === 'admin' ? 50 : a.tope;
    }
    const pct = pvPct(s.descPedido, tope),
      lineas = pvLineas(s.lineas, pvCatalogo(), null, tope);
    const prop = pvProps(),
      n = Number(prop.getProperty('PV_CONSECUTIVO') || 0) + 1;
    prop.setProperty('PV_CONSECUTIVO', String(n));
    const ahora = new Date().toISOString(),
      numero = 'PV-' + String(n).padStart(6, '0');
    const o = {
      id,
      numero,
      version: 1,
      dia: pvDia(ahora),
      registrado_en: ahora,
      estado: 'enviado',
      situacion: 'Vigente',
      asignacion: c,
      ...(porRif ? { confirmacionRif: d.confirmacion } : {}),
      cliente: { nombre: c.nombre, documento: c.documento },
      vendedor: responsable,
      lineas,
      descPedido: pct,
      totales: pvTotales(lineas, pct),
      tasa: null,
      evento: { accion: 'Registro', fecha: ahora, actor: 'Catálogo' }
    };
    if (
      s.tasa &&
      Number.isFinite(s.tasa.tasa) &&
      s.tasa.tasa > 0 &&
      /^\d{4}-\d\d-\d\d$/.test(s.tasa.fecha)
    )
      o.tasa = { tasa: s.tasa.tasa, fecha: s.tasa.fecha };
    pvEscribir(h, o);
    return { orden: pvRecibo(o) };
  });
}
function pvRecibo(o) {
  const { evento, confirmacionRif, inventario, ...recibo } = o;
  if (o.asignacion) {
    const { codigo, ...asignacion } = o.asignacion;
    recibo.asignacion = asignacion;
  }
  return recibo;
}
function pvCambiar(d, cuenta) {
  const motivo = pvTexto(d.motivo, 300);
  if (!motivo) pvFalla('Indica el motivo de la operación.');
  const catalogo = d.accion === 'pv.editar' ? pvCatalogo() : null;
  return pvLock(() => {
    const h = pvHoja(),
      ref = pvIndiceOrdenes(h).get(d.id);
    if (!ref) pvFalla('Orden desconocida.');
    const o = pvLeer(h, ref);
    if (o.version !== d.version || o.situacion === 'Anulada')
      pvFalla('La orden cambió o está anulada. Actualiza el historial.');
    if (d.accion === 'pv.anular') o.situacion = 'Anulada';
    else {
      if (d.documento || d.codigo) {
        o.asignacion = pvBuscarCliente(d.documento, d.codigo);
        o.cliente.documento = o.asignacion.documento;
        o.cliente.nombre = o.asignacion.nombre;
      }
      if (!o.asignacion) pvFalla('Vincula el documento y código del perfil a esta orden anterior.');
      o.lineas = pvLineas(d.lineas, catalogo, o.lineas, 0);
      o.totales = pvTotales(o.lineas, o.descPedido || 0);
      o.detalleIncompleto = false;
      delete o.inventario;
      o.cliente.nota = pvTexto(d.nota, 500);
    }
    o.version++;
    o.evento = {
      accion: o.situacion === 'Anulada' ? 'Anulación' : 'Modificación',
      fecha: new Date().toISOString(),
      actor: cuenta.nombre,
      motivo
    };
    pvEscribir(h, o);
    return { orden: o };
  });
}
// Migración explícita: los registros anteriores no incluían el documento.
// Se preservan sus importes y el responsable original hasta vincular un perfil.
function pvHistoricos(d) {
  return pvLock(() => {
    const origen = pvLibro().getSheetByName('Prepedidos');
    const inicio = Math.max(2, Math.floor(Number(d.inicio) || 2)),
      fin = origen ? origen.getLastRow() : 0;
    if (inicio > fin) return { siguiente: 0, importados: 0, incidencias: [] };
    const ancho = origen.getLastColumn(),
      columnas = origen.getRange(1, 1, 1, ancho).getValues()[0];
    const h = pvHoja(),
      refs = pvIndiceOrdenes(h);
    const filas = origen.getRange(inicio, 1, Math.min(40, fin - inicio + 1), ancho).getValues();
    let importados = 0;
    const incidencias = [];
    filas.forEach((r, i) => {
      const p = {};
      columnas.forEach((k, j) => (p[String(k).trim()] = r[j]));
      if (!p.numero) {
        incidencias.push(inicio + i);
        return;
      }
      const id = 'anterior-' + pvIndice('antiguo', String(p.id || p.numero));
      if (refs.has(id)) return;
      let lineas;
      try {
        lineas = JSON.parse(p.lineas_json);
      } catch (e) {
        lineas = null;
      }
      const fecha = new Date(p.recibido_servidor);
      if (!Number.isFinite(fecha.getTime())) {
        incidencias.push(inicio + i);
        return;
      }
      const detalleIncompleto =
        !Array.isArray(lineas) ||
        !lineas.length ||
        lineas.some(
          (l) =>
            !l ||
            !Number.isInteger(l.id) ||
            !Number.isInteger(l.q) ||
            l.q < 1 ||
            !Number.isFinite(l.precioFinal)
        );
      if (detalleIncompleto) {
        lineas = [];
        incidencias.push(inicio + i);
      }
      const pct = Number(p.descuento_pedido_pct) || 0;
      const o = {
        id,
        numero: pvTexto(p.numero, 70),
        version: 1,
        dia: pvDia(fecha),
        registrado_en: fecha.toISOString(),
        estado: 'enviado',
        situacion: 'Vigente',
        origen: 'Histórico',
        detalleIncompleto,
        asignacion: null,
        vendedor: { nombre: pvTexto(p.vendedor, 100) },
        cliente: pvDatosCliente({
          nombre: p.cliente,
          telefono: p.telefono,
          direccion: p.direccion,
          nota: p.nota
        }),
        lineas,
        descPedido: pct,
        totales: {
          unidades: Number(p.articulos) || 0,
          base: Number(p.subtotal_usd) || 0,
          ahorro: Number(p.ahorro_promociones_usd) || 0,
          vendedor: Number(p.descuento_vendedor_usd) || 0,
          pedidoPct: pct,
          pedido: Number(p.descuento_pedido_usd) || 0,
          descTotal: Number(p.descuento_total_usd) || 0,
          descTotalPct: Number(p.descuento_total_pct) || 0,
          final: Number(p.total_usd) || 0
        },
        tasa:
          Number(p.tasa_bcv) > 0
            ? { tasa: Number(p.tasa_bcv), fecha: pvTexto(p.fecha_tasa, 10) }
            : null,
        evento: {
          accion: 'Importación histórica',
          fecha: new Date().toISOString(),
          actor: 'Administración'
        }
      };
      pvEscribir(h, o);
      refs.set(id, true);
      importados++;
    });
    return {
      importados,
      incidencias,
      siguiente: inicio + filas.length <= fin ? inicio + filas.length : 0
    };
  });
}
function pvEstadoInventario(o) {
  if (o.situacion === 'Anulada') return 'anulada';
  return o.inventario && o.inventario.revisado && o.inventario.elaborado ? 'confirmado' : 'pendiente';
}
function pvControlInventario(d, cuenta) {
  if (!['admin', 'inventario'].includes(cuenta.rol)) pvFalla('Se requiere acceso de inventario.');
  if (typeof d.revisado !== 'boolean' || typeof d.elaborado !== 'boolean' || (d.elaborado && !d.revisado))
    pvFalla('Marca la revisión antes de la elaboración.');
  const factura = pvTexto(d.factura, 80);
  const firma = pvIndice('control-inventario', JSON.stringify([d.id, d.version, d.revisado, d.elaborado, factura]));
  const h = pvLibro().getSheetByName(PV_ORDENES);
  function vigente() {
    const ref = pvIndiceOrdenes(h).get(d.id);
    if (!ref) pvFalla('Orden desconocida.');
    const o = pvLeer(h, ref);
    if (o.situacion === 'Anulada' || (o.version !== d.version && o.inventario?.firma !== firma))
      pvFalla('La orden cambió. Actualiza la tabla antes de guardar.');
    return o;
  }
  const actual = vigente();
  if (actual.inventario?.firma === firma) return { guardado: true, version: actual.version };
  if (d.accion === 'pv.prepararControl') return { firma };
  // GitHub acredita la escritura sobre la rama fija. El token del operador solo viaja a GitHub.
  const url = 'https://raw.githubusercontent.com/Venejugosserver/CATALOGO-1/registro-pedidos/registros/' + firma + '.txt';
  const respuesta = UrlFetchApp.fetch(url + '?v=' + Date.now(), { muteHttpExceptions: true });
  if (respuesta.getResponseCode() !== 200 || respuesta.getContentText().trim() !== firma)
    pvFalla('GitHub todavía no ha publicado la constancia. Vuelve a pulsar Guardar para completar el registro.');
  return pvLock(() => {
    const o = vigente();
    if (o.inventario?.firma !== firma) {
      o.numeroFactura = factura;
      o.inventario = { revisado: d.revisado, elaborado: d.elaborado, firma };
      o.version++;
      o.evento = { accion: 'Control de inventario', fecha: new Date().toISOString(), actor: cuenta.nombre, constancia: firma,
        motivo: (d.revisado ? 'Revisado' : 'Sin revisar') + ' · ' + (d.elaborado ? 'Elaborado' : 'Sin elaborar') };
      pvEscribir(h, o);
    }
    return { guardado: true, version: o.version };
  });
}
function pvAccion(d) {
  if (d.accion === 'pv.perfilRif') {
    const c = pvClientePorRif(d.documento);
    return { ok: true, perfil: { nombre: c.nombre, asesor: c.asesor, habilitado: !!c.codigo && c.codigo !== '0',
      confirmacion: pvConfirmacionRif(c) } };
  }
  if (['pv.registrar', 'pv.registrarRif'].includes(d.accion)) return { ok: true, ...pvRegistrar(d) };
  if (d.accion === 'pv.asesores') return { ok: true, asesores: pvAsesores() };
  if (d.accion === 'pv.perfil') {
    const { nombre, documento, asesor, zona, diaVisita } = pvPerfilElegido(d);
    return { ok: true, perfil: { nombre, documento, asesor, zona, diaVisita: diaVisita || '' } };
  }
  const consulta = ['pv.sesion', 'pv.listar', 'pv.prepararControl', 'pv.guardarControl'].includes(d.accion);
  const a = pvSesion(d.token, !consulta);
  switch (d.accion) {
    case 'pv.sesion':
      return { ok: true, rol: a.rol, nombre: a.nombre };
    case 'pv.listar':
      return { ok: true, ...pvListar(d, a) };
    case 'pv.prepararControl':
    case 'pv.guardarControl':
      return { ok: true, ...pvControlInventario(d, a) };
    case 'pv.maestro':
      return { ok: true, ...pvImportar(d.filas) };
    case 'pv.revisiones': {
      const h = pvLibro().getSheetByName(PV_ORDENES);
      if (!h || h.getLastRow() < 2) return { ok: true, eventos: [] };
      const refs = h.getRange(2, 1, h.getLastRow() - 1, 5).getValues(),
        eventos = [];
      refs.forEach((r, i) => {
        if (r[0] !== d.id) return;
        const o = pvLeer(h, {
          id: r[0],
          dia: String(r[1]).slice(1, 11),
          version: r[2],
          asesor: r[3],
          numero: r[4],
          fila: i + 2
        });
        eventos.push({ version: o.version, ...o.evento });
      });
      return { ok: true, eventos };
    }
    case 'pv.historicos':
      return { ok: true, ...pvHistoricos(d) };
    case 'pv.anular':
    case 'pv.editar':
      return { ok: true, ...pvCambiar(d, a) };
    case 'pv.acceso': {
      const nombre = pvTexto(d.asesor, 100),
        tope = pvPct(d.tope, 50);
      if (!nombre || !Number.isFinite(Number(d.tope)))
        pvFalla('Indica el asesor y su tope de descuento.');
      const token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
      const idx = pvIndice('cuenta', token),
        ref = 'PV_ACT_' + pvIndice('asesor', pvNorm(nombre));
      return pvLock(() => {
        const prop = pvProps(),
          anterior = prop.getProperty(ref);
        prop.setProperty('PV_V_' + idx, pvSellar({ rol: 'vendedor', nombre, tope }, idx));
        if (anterior) prop.deleteProperty('PV_V_' + anterior);
        prop.setProperty(ref, idx);
        return { ok: true, token };
      });
    }
    default:
      pvFalla('Operación desconocida.');
  }
}

// Adaptador del panel existente de estadísticas. Una orden modificada aporta su
// última versión y una anulada deja de sumar ventas y descuentos.
function pvEstadisticas(desde, hasta, legado, descuentos, tasas) {
  const h = pvLibro().getSheetByName(PV_ORDENES),
    refs = pvIndiceOrdenes(h);
  const pedidos = new Map(legado.map((p) => [p.numero, p])),
    porNumero = new Map();
  descuentos.forEach((d) => {
    if (!porNumero.has(d.numero)) porNumero.set(d.numero, []);
    porNumero.get(d.numero).push(d);
  });
  if (h && refs.size) {
    const valores = h.getRange(2, 6, h.getLastRow() - 1, h.getLastColumn() - 5).getValues();
    for (const r of refs.values()) {
      if ((desde && r.dia < desde) || (hasta && r.dia > hasta)) continue;
      const o = pvAbrir(valores[r.fila - 2].join(''), pvContexto(r));
      if (o.situacion === 'Anulada') {
        pedidos.delete(o.numero);
        porNumero.delete(o.numero);
        continue;
      }
      const t = o.totales,
        tasa = o.tasa ? Number(o.tasa.tasa) : 0;
      const comun = {
        numero: o.numero,
        recibido_servidor: o.registrado_en,
        registrado_en: o.registrado_en,
        vendedor: o.asignacion ? o.asignacion.asesor : (o.vendedor || {}).nombre,
        cliente: o.cliente.nombre,
        tasa_bcv: tasa
      };
      pedidos.set(o.numero, {
        ...comun,
        id: o.id,
        telefono: o.cliente.telefono,
        direccion: o.cliente.direccion,
        nota: o.cliente.nota,
        articulos: t.unidades,
        subtotal_usd: t.base,
        ahorro_promociones_usd: t.ahorro,
        descuento_vendedor_usd: t.vendedor,
        descuento_pedido_pct: t.pedidoPct,
        descuento_pedido_usd: t.pedido,
        descuento_total_usd: t.descTotal,
        descuento_total_pct: t.descTotalPct,
        total_usd: t.final,
        total_bs: Math.round(t.final * tasa * 100) / 100,
        descuento_total_bs: Math.round(t.descTotal * tasa * 100) / 100,
        fecha_tasa: o.tasa ? o.tasa.fecha : ''
      });
      if (o.detalleIncompleto) continue;
      porNumero.set(
        o.numero,
        o.lineas
          .filter((l) => l.dv > 0)
          .map((l) => {
            const unit = (Math.round(l.precioCatalogo * 100) - Math.round(l.precioFinal * 100)) / 100,
              total = Math.round(unit * l.q * 100) / 100;
            return {
              ...comun,
              vendedor: o.vendedor ? o.vendedor.nombre : comun.vendedor,
              producto_id: l.id,
              producto: l.producto,
              codigo: l.codigo,
              marca: l.marca,
              cantidad: l.q,
              precio_catalogo_usd: l.precioCatalogo,
              descuento_vendedor_pct: l.dv,
              precio_final_usd: l.precioFinal,
              descuento_unitario_usd: unit,
              descuento_total_usd: total,
              total_linea_usd: l.totalLinea,
              descuento_total_bs: Math.round(total * tasa * 100) / 100,
              total_linea_bs: Math.round(l.totalLinea * tasa * 100) / 100
            };
          })
      );
    }
  }
  return {
    ok: true,
    prepedidos: [...pedidos.values()].sort((a, b) =>
      String(a.recibido_servidor).localeCompare(String(b.recibido_servidor))
    ),
    descuentos: [...porNumero.values()].flat(),
    tasas
  };
}
