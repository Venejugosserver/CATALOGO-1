/* Pedidos vendedores. Instalar en el mismo proyecto V8 que conector.gs. */
const PV_ORDENES = 'PV_Ordenes';
const PV_COLUMNAS = ['id', 'fecha de venta', 'versión', 'índice asesor', 'número', 'contenido cifrado'];
const PV_STOCK = 'PV_Stock';
const PV_STOCK_COLS = ['id', 'codigo', 'producto', 'stock_inicial', 'descontado', 'disponible', 'actualizado'];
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
// Con muchos pedidos simultáneos el navegador reintenta al recibir OCUPADO; el id del intento evita duplicados.
function pvLock(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) pvFalla('OCUPADO: el servidor está atendiendo muchos pedidos. Reintentando…');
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
  const t = String(token || '').trim();
  if (!t || t.length > 128) pvFalla('Acceso privado no válido.');
  const prop = pvProps(),
    general = prop.getProperty('PV_ADMIN');
  if (general && general.length >= 6 && pvIndice('acceso', general) === pvIndice('acceso', t))
    return { rol: 'admin', nombre: 'Administración' };
  const inventario = prop.getProperty('PV_INVENTARIO');
  if (!admin && inventario && inventario.length >= 6 && pvIndice('acceso', inventario) === pvIndice('acceso', t))
    return { rol: 'inventario', nombre: 'Inventario' };
  if (!/^[a-f0-9]{64}$/i.test(t)) pvFalla('Acceso privado no válido.');
  const id = pvIndice('cuenta', t),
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
const PV_CAB_RIF_NUMERICO = 'índice RIF sin letra';
function pvClienteSinPrefijo(rif) {
  const hoja = pvMaestroActivo(), n = hoja.getLastRow() - 1;
  if (hoja.getRange(1, 7).getValue() === PV_CAB_RIF_NUMERICO) {
    const clave = pvIndice('rif-sin-letra', rif);
    const fila = hoja.getRange(2, 7, n, 1).createTextFinder(clave).matchEntireCell(true).findNext();
    if (!fila) return null;
    const pos = fila.getRow();
    const filaCliente = hoja.getRange(pos, 1, 1, 8).getValues()[0];
    if (filaCliente[7] === 'varios') pvFalla('Hay más de un cliente con ese número. Agrega la letra inicial de tu RIF.');
    const [indice, perfil] = filaCliente;
    return pvAbrir(perfil, 'cliente|' + indice);
  }
  // Compatibilidad con maestros anteriores a la columna de búsqueda numérica.
  const claves = new Set(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ', letra => pvIndice('documento', letra + rif)));
  claves.add(pvIndice('documento', rif));
  const indices = hoja.getRange(2, 1, n, 1).getValues();
  let fila = 0;
  for (let i = 0; i < indices.length; i++) {
    if (!claves.has(indices[i][0])) continue;
    if (fila) pvFalla('Hay más de un cliente con ese número. Agrega la letra inicial de tu RIF.');
    fila = i + 2;
  }
  if (!fila) return null;
  return pvAbrir(hoja.getRange(fila, 2).getValue(), 'cliente|' + indices[fila - 2][0]);
}
function pvClientePorRif(valor) {
  const rif = pvDoc(valor);
  if (!/^[A-Z]?[0-9]{8,10}[A-Z0-9]{0,3}$/.test(rif)) pvFalla('Escribe todos los dígitos del RIF. La letra inicial es opcional.');
  const c = /^[A-Z]/.test(rif) ? pvIndiceClientes()(rif) : pvClienteSinPrefijo(rif);
  if (!c) pvFalla('No encontramos ese RIF en el maestro. Revisa el documento o contacta al vendedor de tu zona.');
  return c;
}
// Solo para la vista previa. El registro de pedidos consulta siempre el maestro.
// El identificador de cada importación separa las entradas de perfiles anteriores.
function pvVistaRif(valor) {
  const rif = pvDoc(valor);
  const maestro = pvProps().getProperty('PV_MAESTRO');
  if (!maestro) pvFalla('Administración debe cargar el maestro de clientes.');
  const cache = pvCache();
  const clave = 'vistaRif1|' + pvIndice('vista-rif', maestro + '|' + rif);
  if (cache) {
    try {
      const dato = cache.get(clave);
      if (dato) return pvAbrir(dato, clave);
    } catch (e) { /* Si la caché falla, se lee el maestro cifrado. */ }
  }
  const c = pvClientePorRif(rif);
  const perfil = { nombre: c.nombre, asesor: c.asesor, zona: c.zona, sector: c.sector || null,
    diaVisita: c.diaVisita || '', habilitado: !!c.codigo && c.codigo !== '0', confirmacion: pvConfirmacionRif(c) };
  if (cache) {
    try { cache.put(clave, pvSellar(perfil, clave), 120); }
    catch (e) { /* La caché es opcional. */ }
  }
  return perfil;
}
function pvRifDelRecibo(documento, valor) {
  const rif = pvDoc(valor);
  return documento === rif || documento.replace(/^[A-Z]/, '') === rif;
}
function pvConfirmacionRif(c) {
  return pvIndice('confirmar-asesor', JSON.stringify([c.documento, c.nombre, c.asesor, c.zona, c.sector || null, c.diaVisita]));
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
const idxAsesor = (nombre) =>
  nombre ? pvIndice('asesor', pvNorm(nombre) === 'SIN VINCULAR' ? '' : pvNorm(nombre)) : '';
function pvAsesores() {
  const clave = 'pvAses1|' + (pvProps().getProperty('PV_MAESTRO') || '');
  const enCache = pvCacheLeer(clave);
  if (enCache) return enCache;
  const hoja = pvMaestroActivo(), total = hoja.getLastRow() - 1;
  const cantidad = Number(hoja.getRange(1, 4).getValue());
  const lista = cantidad > 0
    ? hoja.getRange(2, 3, cantidad, 1).getValues().map(([valor]) => pvAbrir(valor, 'asesor-maestro'))
    : (() => {
        // Compatibilidad con un maestro importado antes de guardar el directorio.
        const nombres = new Map();
        for (const [indice, valor] of hoja.getRange(2, 1, total, 2).getValues()) {
          const { asesor } = pvAbrir(valor, 'cliente|' + indice);
          nombres.set(pvNorm(asesor), asesor);
        }
        const nueva = Array.from(nombres.values()).sort();
        pvGuardarDirectorio(hoja, nueva);
        return nueva;
      })();
  pvCacheGuardar(clave, lista, 300);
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
function pvResumenZonas(filas) {
  const zonas = new Map();
  for (const fila of filas) {
    const zona = pvNorm(fila.zona), asesor = pvNorm(fila.asesor);
    if (!zonas.has(zona)) zonas.set(zona, new Map());
    const grupo = zonas.get(zona);
    if (!grupo.has(asesor)) grupo.set(asesor, { asesor, clientes: 0, habilitados: 0 });
    const cuenta = grupo.get(asesor);
    cuenta.clientes++;
    if (pvCodigo(fila.codigo) && pvCodigo(fila.codigo) !== '0') cuenta.habilitados++;
  }
  return Array.from(zonas, ([zona, grupo]) => ({
    zona, asesores: Array.from(grupo.values()).sort((a,b) => b.clientes - a.clientes || a.asesor.localeCompare(b.asesor))
  })).sort((a,b) => a.zona.localeCompare(b.zona));
}
function pvGuardarZonas(hoja, zonas) {
  hoja.getRange(2, 5, zonas.length, 2).setValues(zonas.map(z => [pvSellar(z.zona, 'zona-alta'), pvSellar(z.asesores, 'ruta|' + z.zona)]));
  hoja.getRange(1, 5).setValues([[zonas.length]]);
}
function pvContactos() {
  const dato = pvProps().getProperty('PV_CONTACTOS_WA');
  return dato ? pvAbrir(dato, 'whatsapp-comercial') : [];
}
function pvGuardarContactos(filas, compartidos) {
  if (!Array.isArray(filas) || !filas.length) pvFalla('Selecciona el directorio de vendedores.');
  const nombres = new Set(), contactos = filas.map(f => {
    const asesor = pvNorm(pvTexto(f.asesor, 100)), telefono = String(f.telefono || '');
    if (!asesor || nombres.has(asesor) || !/^[1-9]\d{7,14}$/.test(telefono))
      pvFalla('Hay un nombre duplicado o un número internacional inválido.');
    nombres.add(asesor);
    return { asesor, telefono };
  });
  if (compartidos !== true && new Set(contactos.map(c => c.telefono)).size !== contactos.length)
    pvFalla('Confirma las líneas compartidas antes de activar el directorio.');
  const sellado = pvSellar(contactos, 'whatsapp-comercial');
  if (sellado.length > 9000) pvFalla('El directorio supera el tamaño admitido para los contactos.');
  return pvLock(() => {
    const hoja = pvMaestroActivo();
    if (!Number(hoja.getRange(1, 5).getValue())) {
      const perfiles = hoja.getRange(2, 1, hoja.getLastRow()-1, 2).getValues().filter(r=>r[0])
        .map(([idx, dato]) => pvAbrir(dato, 'cliente|' + idx));
      pvGuardarZonas(hoja, pvResumenZonas(perfiles));
    }
    pvProps().setProperty('PV_CONTACTOS_WA', sellado);
    return { guardados: contactos.length };
  });
}
function pvRutaAlta(d) {
  if (!pvProps().getProperty('PV_CONTACTOS_WA')) pvFalla('Directorio comercial pendiente de activación.');
  const hoja = pvMaestroActivo(), n = Number(hoja.getRange(1, 5).getValue());
  if (!n) pvFalla('Administración debe activar el directorio de WhatsApp en Maestro de clientes.');
  const zonas = hoja.getRange(2, 5, n, 1).getValues().map(([dato]) => pvAbrir(dato, 'zona-alta'));
  if (d.accion === 'pv.zonasAlta') return { zonas, asesoresPorZona: true };
  const zona = pvNorm(d.zona), pos = zonas.indexOf(zona);
  if (pos < 0) pvFalla('Selecciona una zona del maestro.');
  const asesores = pvAbrir(hoja.getRange(pos + 2, 6).getValue(), 'ruta|' + zona);
  const directorio = new Map(pvContactos().map(c => [c.asesor, c.telefono]));
  const internos = new Set(['', 'SIN VINCULAR', 'DIRECTO OFICINA', 'RECUPERACION']);
  const contactos = asesores.filter(a => !internos.has(pvNorm(a.asesor)))
    .map(a => ({ asesor: a.asesor, telefono: directorio.get(a.asesor) || '' }))
    .sort((a, b) => a.asesor.localeCompare(b.asesor, 'es'));
  return { zona, contactos };
}

function pvImportar(filas) {
  if (!Array.isArray(filas) || !filas.length || filas.length > 20000)
    pvFalla('El archivo debe contener entre 1 y 20.000 perfiles.');
  const vistos = new Set(), asesores = new Map();
  let sinCodigo = 0;
  const indicesNumericos = [], posicionNumerica = new Map();
  const valores = filas.map((fila, i) => {
    const c = {
      documento: pvDoc(fila.documento),
      codigo: pvCodigo(fila.codigo),
      nombre: pvTexto(fila.nombre, 180),
      zona: pvTexto(fila.zona, 100),
      sector: {
        municipio: pvTexto(fila.sector && fila.sector.municipio, 100),
        parroquia: pvTexto(fila.sector && fila.sector.parroquia, 100),
        ruta: pvTexto(fila.sector && fila.sector.ruta, 100)
      },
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
    const numero = c.documento.replace(/^[A-Z]/, '');
    if (posicionNumerica.has(numero)) {
      indicesNumericos[posicionNumerica.get(numero)][1] = 'varios';
      indicesNumericos.push(['', '']);
    } else {
      posicionNumerica.set(numero, i);
      indicesNumericos.push([pvIndice('rif-sin-letra', numero), '']);
    }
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
      hoja.getRange(1, 7, indicesNumericos.length + 1, 2)
        .setValues([[PV_CAB_RIF_NUMERICO, 'coincidencias'], ...indicesNumericos]);
      pvGuardarDirectorio(hoja, Array.from(asesores.values()).sort());
      pvGuardarZonas(hoja, pvResumenZonas(filas));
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
// Última revisión de un id sin leer el índice completo de la hoja.
function pvRefPorId(h, id) {
  if (!h || h.getLastRow() < 2) return null;
  const celdas = h.getRange(2, 1, h.getLastRow() - 1, 1).createTextFinder(id).matchEntireCell(true).findAll();
  if (!celdas.length) return null;
  const fila = celdas[celdas.length - 1].getRow();
  const r = h.getRange(fila, 1, 1, 5).getValues()[0];
  return { id: r[0], dia: String(r[1]).slice(1, 11), fecha: String(r[1]).slice(12), version: r[2], asesor: r[3], numero: r[4], fila };
}
// Descifra por bloques de filas las revisiones indicadas.
function pvLeerBloques(h, refs, fn) {
  if (!h || !refs.length) return;
  const bloques = new Map(), bloquesDe = 100;
  for (const ref of refs) {
    const inicio = 2 + Math.floor((ref.fila - 2) / bloquesDe) * bloquesDe;
    if (!bloques.has(inicio)) bloques.set(inicio, []);
    bloques.get(inicio).push(ref);
  }
  const ultimaFila = h.getLastRow(), ancho = h.getLastColumn() - 5;
  for (const [inicio, grupo] of bloques) {
    const filas = h.getRange(inicio, 6, Math.min(bloquesDe, ultimaFila - inicio + 1), ancho).getValues();
    for (const ref of grupo) fn(pvAbrir(filas[ref.fila - inicio].join(''), pvContexto(ref)), ref);
  }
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
  const cache = pvCache();
  if (cache) cache.remove(pvPrefijoVisitas(pvProps().getProperty('PV_MAESTRO')) + o.dia);
}
// 0 = sin asignar. El maestro puede indicar varias opciones de visita.
const PV_DIAS_VISITA = ['SIN ASIGNAR','LUNES','MARTES','MIERCOLES','JUEVES','VIERNES','SABADO','DOMINGO'];
const PV_ALIAS_VISITA = new Map();
['','LU LUN','MA MAR','MI MIE MIER','JU JUE JUEV','VI VIE','SA SAB','DO DOM'].forEach((lista,i) => {
  if (i) for (const k of [PV_DIAS_VISITA[i], ...lista.split(' ')]) PV_ALIAS_VISITA.set(k,i);
});
function pvDiasVisita(texto) {
  const partes = pvNorm(texto).split(/[\s,.;/|+&-]+/).filter(t => t && t !== 'Y');
  const dias = new Set(partes.map(t => PV_ALIAS_VISITA.get(t)));
  return !dias.size || dias.has(undefined) ? [0] : [...dias];
}
// La venta conserva su fecha de Caracas. La agenda elige una sola fecha, de hoy a seis días.
function pvDesplazar(iso, dias) {
  const f = new Date(iso + 'T00:00:00Z');
  if (!Number.isFinite(f.getTime()) || f.toISOString().slice(0,10) !== iso) pvFalla('Revisa el intervalo de fechas.');
  f.setUTCDate(f.getUTCDate() + dias);
  return f.toISOString().slice(0,10);
}
function pvProgramar(iso, opciones) {
  if (!opciones[0]) return '';
  const inicio = new Date(iso + 'T00:00:00Z').getUTCDay() || 7;
  return pvDesplazar(iso, Math.min(...opciones.map(n => (n - inicio + 7) % 7)));
}
// Solo para lectura. No altera pedidos, revisiones ni el asesor histórico.
// Lee el maestro una vez por consulta y solo si faltan visitas en órdenes vinculadas.
const pvPrefijoVisitas = maestro => 'pvA3|' + (maestro || '') + '|';
function pvVisitasConsulta() {
  const maestro = pvProps().getProperty('PV_MAESTRO');
  const vistos = new Map();
  let perfiles;
  function completar(o) {
    const a = o.asignacion;
    if (!maestro || !a || !a.documento || !a.asesor || !a.codigo || a.codigo === '0' ||
        (pvNorm(a.diaVisita) && pvNorm(a.diaVisita) !== 'SIN ASIGNAR')) return o;
    if (!perfiles) {
      const hoja = pvLibro().getSheetByName(maestro);
      const n = hoja && hoja.getLastRow() - 1;
      perfiles = new Map(n > 0 ? hoja.getRange(2, 1, n, 2).getValues() : []);
    }
    const doc = pvDoc(a.documento);
    if (!vistos.has(doc)) {
      const k = pvIndice('documento', doc), dato = perfiles.get(k);
      const c = dato && pvAbrir(dato, 'cliente|' + k);
      vistos.set(doc, c && { codigo: c.codigo, asesor: c.asesor, dia: c.diaVisita });
    }
    const c = vistos.get(doc);
    if (!c || !c.dia || c.codigo !== pvCodigo(a.codigo) || pvNorm(c.asesor) !== pvNorm(a.asesor)) return o;
    return { ...o, asignacion: { ...a, diaVisita: c.dia }, visitaDesdeMaestro: true };
  }
  return { completar, prefijo: pvPrefijoVisitas(maestro) };
}
function pvListar(d, cuenta) {
  const h = pvLibro().getSheetByName(PV_ORDENES);
  const diaPedido = Number(d.diaPedido || 0);
  if (!Number.isInteger(diaPedido) || diaPedido < 0 || diaPedido > 7)
    pvFalla('Revisa el día del pedido.');
  const desde = d.desde || '',
    hasta = d.hasta || '';
  if (
    [desde, hasta].some((x) => x && !/^\d{4}-\d\d-\d\d$/.test(x)) ||
    (desde && hasta && desde > hasta)
  )
    pvFalla('Revisa el intervalo de fechas.');
  const asesor = cuenta.rol === 'vendedor' ? cuenta.nombre : pvTexto(d.asesor, 100);
  const idx = idxAsesor(asesor);
  const todos = [...pvIndiceOrdenes(h).values()];
  const programada = d.programada === true;
  const inicio = programada && desde ? pvDesplazar(desde, -6) : desde;
  const refs = todos
    .filter(
      // r.dia es la fecha local de Caracas. Se filtra antes de paginar y calcular totales.
      (r) => (!inicio || r.dia >= inicio) && (!hasta || r.dia <= hasta) && (!idx || r.asesor === idx) &&
        (!diaPedido || (new Date(r.dia + 'T00:00:00Z').getUTCDay() || 7) === diaPedido)
    )
    .sort(
      (a, b) =>
        b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero) || b.id.localeCompare(a.id)
    );
  const offset = Math.max(0, Math.floor(Number(d.offset) || 0));
  const ordenes = [], dias = new Map(), busqueda = pvNorm(pvTexto(d.buscar, 150));
  const visita = pvNorm(d.visita), estado = d.estado || '', visitas = pvVisitasConsulta();
  const filtroDia = PV_DIAS_VISITA.indexOf(visita);
  if (!programada && !visita && !estado && !busqueda) {
    const seleccion = refs.slice(offset, offset + 40), porId = new Map();
    pvLeerBloques(h, seleccion, (o, ref) => porId.set(ref.id, visitas.completar(o)));
    for (const ref of seleccion) ordenes.push(porId.get(ref.id));
    const conDatosSet = new Set(refs.map((r) => r.dia)), conDatos = [...conDatosSet];
    const agregados = pvAgregados(h, todos.filter((r) => conDatosSet.has(r.dia)), conDatos, visitas);
    for (const dia of conDatos) {
      const agg = agregados.get(dia), resumen = { dia, cantidad: 0, centavos: 0 };
      if (agg) {
        for (const k of Object.keys(agg.a)) {
          if (idx && k !== idx) continue;
          resumen.cantidad += agg.a[k].p;
          resumen.centavos += agg.a[k].c;
        }
      }
      dias.set(dia, resumen);
    }
    return { ordenes, total: refs.length, diaPedidoAplicado: diaPedido, dias: Array.from(dias.values()).sort((a, b) => b.dia.localeCompare(a.dia)) };
  }
  // Con filtros de contenido: descifra por bloques solo las revisiones vigentes del alcance autorizado.
  const resultados = new Map(), enMemoria = new Map();
  pvLeerBloques(h, refs, (o, ref) => {
    o = visitas.completar(o);
    const a = o.asignacion || {}, diaVisita = a.diaVisita || 'SIN ASIGNAR';
    if (estado && estado !== pvEstadoInventario(o)) return;
    const opciones = pvDiasVisita(diaVisita);
    const dia = programada ? pvProgramar(ref.dia, opciones) : ref.dia;
    if (programada && (!dia || (desde && dia < desde) || (hasta && dia > hasta))) return;
    if (visita && (programada ? (new Date(dia + 'T00:00:00Z').getUTCDay() || 7) !== filtroDia : !opciones.includes(filtroDia))) return;
    const campos = [o.numero, o.numeroFactura, o.cliente.nombre, a.documento, a.codigo, a.asesor, a.zona, diaVisita];
    if (busqueda && !campos.some(x => pvNorm(x).includes(busqueda)) &&
        !(pvDoc(busqueda) && pvDoc(a.documento).includes(pvDoc(busqueda)))) return;
    const resumen = dias.get(dia) || { dia, cantidad: 0, centavos: 0 };
    if (o.situacion !== 'Anulada') {
      resumen.cantidad++;
      resumen.centavos += Math.round(o.totales.final * 100);
    }
    dias.set(dia, resumen);
    resultados.set(ref.id, dia);
    if (enMemoria.size < 200) enMemoria.set(ref.id, o);
  });
  const filtradas = refs.filter(r => resultados.has(r.id));
  if (programada) filtradas.sort((a,b) => resultados.get(a.id).localeCompare(resultados.get(b.id)));
  const seleccion = filtradas.slice(offset, offset + 40);
  const faltan = seleccion.filter(r => !enMemoria.has(r.id));
  pvLeerBloques(h, faltan, (o, ref) => enMemoria.set(ref.id, visitas.completar(o)));
  for (const ref of seleccion) ordenes.push(enMemoria.get(ref.id));
  return { ordenes, total: resultados.size, diaPedidoAplicado: diaPedido, programadaAplicada: programada,
    dias: Array.from(dias.values()).sort((a, b) => programada ? a.dia.localeCompare(b.dia) : b.dia.localeCompare(a.dia)) };
}
/* ---------------- Caché y analítica ---------------- */
function pvCache() {
  try {
    return typeof CacheService !== 'undefined' ? CacheService.getScriptCache() : null;
  } catch (e) {
    return null;
  }
}
// Valores grandes en varios trozos (límite de 100 KB por clave en CacheService).
function pvCacheLeer(clave) {
  const cache = pvCache();
  if (!cache) return null;
  const n = Number(cache.get(clave + '#n'));
  if (!n) return null;
  const claves = Array.from({ length: n }, (_, i) => clave + '#' + i), trozos = cache.getAll(claves);
  if (claves.some((k) => trozos[k] == null)) return null;
  try {
    return JSON.parse(claves.map((k) => trozos[k]).join(''));
  } catch (e) {
    return null;
  }
}
function pvCacheGuardar(clave, valor, segundos) {
  const cache = pvCache();
  if (!cache) return;
  const partes = JSON.stringify(valor).match(/[\s\S]{1,90000}/g) || [''];
  if (partes.length > 50) return;
  const datos = { [clave + '#n']: String(partes.length) };
  partes.forEach((p, i) => (datos[clave + '#' + i] = p));
  try {
    cache.putAll(datos, segundos);
  } catch (e) {
    /* la caché es opcional */
  }
}
function pvCacheBorrar(clave) {
  const cache = pvCache();
  if (!cache) return;
  const n = Number(cache.get(clave + '#n'));
  cache.remove(clave + '#n');
  for (let i = 0; i < n; i++) cache.remove(clave + '#' + i);
}
const pvClienteCorto = (o) =>
  pvIndice('cliente-analitica', (o.asignacion && o.asignacion.documento) || 'sin|' + pvNorm(o.cliente && o.cliente.nombre)).slice(0, 12);
function pvSumarDia(agg, o, asesorIdx) {
  const a = o.asignacion || {};
  const g = agg.a[asesorIdx] || (agg.a[asesorIdx] = { n: a.asesor || 'Sin vincular', p: 0, c: 0, x: 0, cl: [], visitas: Array(8).fill(0), agenda: {} });
  if (o.situacion === 'Anulada') {
    g.x++;
    return;
  }
  const opciones = pvDiasVisita(a.diaVisita), cita = pvProgramar(o.dia, opciones);
  for (const i of opciones) g.visitas[i]++;
  if (cita) g.agenda[cita] = (g.agenda[cita] || 0) + 1;
  g.p++;
  g.c += Math.round(o.totales.final * 100);
  const cl = pvClienteCorto(o);
  if (!g.cl.includes(cl)) g.cl.push(cl);
}
// Agregado por día (todas las cuentas). Se invalida en cada escritura de ese día.
function pvAgregados(h, refs, dias, visitas = pvVisitasConsulta()) {
  const cache = pvCache(), hoy = pvDia(Date.now()), res = new Map(), faltan = new Set();
  const guardados = cache && dias.length ? cache.getAll(dias.map((d) => visitas.prefijo + d)) : {};
  for (const d of dias) {
    const v = guardados[visitas.prefijo + d];
    if (v) res.set(d, JSON.parse(v));
    else faltan.add(d);
  }
  if (!faltan.size) return res;
  const nuevos = new Map([...faltan].map((d) => [d, { a: {} }]));
  pvLeerBloques(h, refs.filter((r) => faltan.has(r.dia)), (o, ref) => pvSumarDia(nuevos.get(ref.dia), visitas.completar(o), ref.asesor));
  const hoyGuardar = {}, otrosGuardar = {};
  for (const [d, agg] of nuevos) {
    res.set(d, agg);
    const s = JSON.stringify(agg);
    if (s.length < 95000) (d >= hoy ? hoyGuardar : otrosGuardar)[visitas.prefijo + d] = s;
  }
  try {
    if (cache && Object.keys(hoyGuardar).length) cache.putAll(hoyGuardar, 120);
    if (cache && Object.keys(otrosGuardar).length) cache.putAll(otrosGuardar, 21600);
  } catch (e) {
    /* la caché es opcional */
  }
  return res;
}
function pvAnalitica(d, cuenta) {
  const desde = String(d.desde || ''), hasta = String(d.hasta || '');
  if (![desde, hasta].every((x) => /^\d{4}-\d\d-\d\d$/.test(x)) || desde > hasta)
    pvFalla('Revisa el intervalo de fechas.');
  const dias = [];
  for (let t = Date.parse(desde + 'T12:00:00Z'), fin = Date.parse(hasta + 'T12:00:00Z'); t <= fin; t += 86400000)
    dias.push(new Date(t).toISOString().slice(0, 10));
  if (dias.length > 62) pvFalla('Consulta como máximo 62 días en la analítica.');
  const asesor = cuenta.rol === 'vendedor' ? cuenta.nombre : pvTexto(d.asesor, 100);
  const idx = idxAsesor(asesor);
  const h = pvLibro().getSheetByName(PV_ORDENES);
  const inicio = pvDesplazar(desde, -6);
  const refs = h ? [...pvIndiceOrdenes(h).values()].filter((r) => r.dia >= inicio && r.dia <= hasta) : [];
  const conDatos = [...new Set(refs.map((r) => r.dia))];
  const agregados = pvAgregados(h, refs, conDatos);
  // Solo la agenda incorpora registros anteriores al mes. Las ventas siguen su fecha original.
  const agenda = {};
  for (const agg of agregados.values()) {
    for (const k of Object.keys(agg.a)) {
      if (idx && k !== idx) continue;
      const citas = agg.a[k].agenda;
      for (const fecha of Object.keys(citas)) {
        if (fecha >= desde && fecha <= hasta) agenda[fecha] = (agenda[fecha] || 0) + citas[fecha];
      }
    }
  }
  const totalCl = new Set(), porAsesor = new Map(), visitas = Array(8).fill(0);
  let pedidos = 0, centavos = 0, anulados = 0;
  const porDia = dias.map((dia) => {
    const agg = agregados.get(dia), fila = { dia, pedidos: 0, clientes: 0, centavos: 0, anulados: 0 };
    if (!agg) return fila;
    const cl = new Set();
    for (const k of Object.keys(agg.a)) {
      if (idx && k !== idx) continue;
      const g = agg.a[k];
      g.visitas.forEach((n,i) => { visitas[i] += n; });
      fila.pedidos += g.p;
      fila.centavos += g.c;
      fila.anulados += g.x;
      g.cl.forEach((c) => (cl.add(c), totalCl.add(c)));
      const s = porAsesor.get(k) || { asesor: g.n, pedidos: 0, centavos: 0, anulados: 0, cl: new Set() };
      s.pedidos += g.p;
      s.centavos += g.c;
      s.anulados += g.x;
      g.cl.forEach((c) => s.cl.add(c));
      porAsesor.set(k, s);
    }
    fila.clientes = cl.size;
    pedidos += fila.pedidos;
    centavos += fila.centavos;
    anulados += fila.anulados;
    return fila;
  });
  return {
    dias: porDia, agenda,
    visitas,
    asesores: [...porAsesor.values()]
      .map(({ cl, ...s }) => ({ ...s, clientes: cl.size }))
      .sort((a, b) => b.centavos - a.centavos),
    totales: { pedidos, clientes: totalCl.size, centavos, anulados }
  };
}
function pvCatalogo(commit, sinCache) {
  const ref = /^[a-f0-9]{40}$/i.test(commit || '') ? commit : 'main';
  if (ref === 'main' && !sinCache) {
    const enCache = pvCacheLeer('pvCatalogo2');
    if (enCache) return new Map(enCache.map((p) => [p.id, p]));
  }
  const base = 'https://raw.githubusercontent.com/Venejugosserver/CATALOGO-1/' + ref + '/';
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
  // Solo los campos que usa el servidor, para caber en caché (GitHub ya sirve el catálogo con 5 min de caché).
  const lista = productos.map((p) => ({
    id: p.id,
    precio: p.precio,
    stock: p.stock,
    oculto: p.oculto === true || undefined,
    producto: p.producto,
    marca: p.marca,
    codigo: p.codigo,
    unidad: p.unidad,
    descCatalogo: Math.max(Number(p.descuento) || 0, indice.get(p.id) || 0)
  }));
  pvCacheGuardar('pvCatalogo2', lista, 120);
  return new Map(lista.map((p) => [p.id, p]));
}
/* ---------------- Hoja de stock descontable (PV_Stock) ---------------- */
function pvFirmaStock(catalogo) {
  const items = [...catalogo.values()]
    .sort((a, b) => a.id - b.id)
    .map((p) => p.id + ':' + Math.max(0, Math.floor(Number(p.stock) || 0)));
  return pvIndice('stock', items.join(','));
}
function pvStockCacheGuardar(digest, mapaObj) {
  pvCacheGuardar('pvStock1', { digest, mapa: mapaObj }, 120);
}
function pvStockSincronizar(catalogo, forzar) {
  const firma = pvFirmaStock(catalogo), prop = pvProps(), digestActual = prop.getProperty('PV_STOCK_DIGEST');
  const libro = pvLibro();
  let h = libro.getSheetByName(PV_STOCK);
  if (!forzar && h && digestActual === firma && h.getLastRow() >= 2)
    return { h, firma, yaSincronizado: true };
  if (!h) h = libro.insertSheet(PV_STOCK);
  const ahora = new Date().toISOString();
  const filas = [...catalogo.values()]
    .sort((a, b) => a.id - b.id)
    .map((p) => {
      const ini = Math.max(0, Math.floor(Number(p.stock) || 0));
      return [p.id, p.codigo || '', p.producto || '', ini, 0, ini, ahora];
    });
  const total = filas.length + 1;
  if (h.getMaxRows() < total) h.insertRowsAfter(h.getMaxRows(), total - h.getMaxRows());
  const ultimaAnterior = h.getLastRow();
  h.getRange(1, 1, total, PV_STOCK_COLS.length).setValues([PV_STOCK_COLS, ...filas]);
  if (ultimaAnterior > total && typeof h.deleteRows === 'function')
    h.deleteRows(total + 1, ultimaAnterior - total);
  prop.setProperty('PV_STOCK_DIGEST', firma);
  const mapaObj = {};
  for (const r of filas) mapaObj[r[0]] = r[5];
  pvStockCacheGuardar(firma, mapaObj);
  return { h, firma, yaSincronizado: false };
}
function pvLeerStockMapa(h) {
  const ult = h.getLastRow();
  if (ult < 2) return { filas: [], porId: new Map() };
  const filas = h.getRange(2, 1, ult - 1, 7).getValues();
  const porId = new Map();
  filas.forEach((r, idx) => {
    const id = Number(r[0]);
    if (!id) return;
    porId.set(id, {
      idx,
      fila: idx + 2,
      id,
      inicial: Math.max(0, Number(r[3]) || 0),
      descontado: Math.max(0, Number(r[4]) || 0),
      disponible: Math.max(0, Number(r[5]) || 0)
    });
  });
  return { filas, porId };
}
function pvAplicarMovimientosStock(h, firma, movimientos, ahora) {
  const datos = pvLeerStockMapa(h);
  const tocadas = [];
  for (const m of movimientos) {
    if (!m.delta) continue;
    const reg = datos.porId.get(m.id);
    const disp = reg ? reg.disponible : 0;
    if (!reg || (m.delta > 0 && disp < m.delta))
      pvFalla('Stock insuficiente para ' + (m.producto || 'el producto ' + m.id) + ' (disponibles: ' + disp + ').');
    const nuevoDesc = Math.max(0, reg.descontado + m.delta);
    const nuevoDisp = Math.max(0, disp - m.delta);
    reg.descontado = nuevoDesc;
    reg.disponible = nuevoDisp;
    datos.filas[reg.idx][4] = nuevoDesc;
    datos.filas[reg.idx][5] = nuevoDisp;
    datos.filas[reg.idx][6] = ahora;
    tocadas.push(reg);
  }
  if (tocadas.length === 1) {
    const r = tocadas[0];
    h.getRange(r.fila, 5, 1, 3).setValues([[r.descontado, r.disponible, ahora]]);
  } else if (tocadas.length > 1) {
    h.getRange(2, 5, datos.filas.length, 3).setValues(datos.filas.map((r) => [r[4], r[5], r[6]]));
  }
  const mapaObj = {};
  for (const reg of datos.porId.values()) mapaObj[reg.id] = reg.disponible;
  pvStockCacheGuardar(firma, mapaObj);
  const parcial = {};
  for (const r of tocadas) parcial[r.id] = r.disponible;
  return parcial;
}
function pvStockEnCache() {
  const cache = pvCacheLeer('pvStock1');
  return cache && cache.digest === pvProps().getProperty('PV_STOCK_DIGEST') ? cache.mapa : null;
}
function pvConsultarStock() {
  // El panel invalida esta caché al publicar y cada movimiento la actualiza.
  // Una visita normal no necesita descargar, deserializar ni ordenar el catálogo.
  const actual = pvStockEnCache();
  if (actual) return { stock: actual };
  return pvLock(() => {
    // Otra visita pudo haber reconstruido la caché mientras se esperaba el candado.
    const reciente = pvStockEnCache();
    if (reciente) return { stock: reciente };
    const { h, firma: f } = pvStockSincronizar(pvCatalogo(), false);
    const { porId } = pvLeerStockMapa(h), mapa = {};
    for (const reg of porId.values()) mapa[reg.id] = reg.disponible;
    pvStockCacheGuardar(f, mapa);
    return { stock: mapa };
  });
}
function pvRefrescarStock(commit, forzar) {
  pvCacheBorrar('pvCatalogo2');
  pvCacheBorrar('pvStock1');
  const catalogo = pvCatalogo(commit, true);
  return pvLock(() => {
    const { firma, yaSincronizado } = pvStockSincronizar(catalogo, !!forzar);
    return { ok: true, sincronizado: !yaSincronizado || !!forzar, digest: firma, productos: catalogo.size };
  });
}
function pvPct(x, max) {
  const n = Number(x || 0);
  if (!Number.isFinite(n) || n < 0 || n > max || Math.abs(n * 10 - Math.round(n * 10)) > 1e-7)
    pvFalla('Porcentaje de descuento no válido.');
  return n;
}
function pvLineas(lineas, catalogo, anteriores, tope, verificarStock = true) {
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
    // Ocultar un producto no debe reiniciar el ciclo de stock ni invalidar pedidos anteriores.
    if (p && p.oculto && (!anterior || q > anterior.q))
      pvFalla('El producto ' + id + ' ya no está en el catálogo. Actualiza tu pedido.');
    if ((!anterior || q > anterior.q) && (!p || !(p.precio > 0) || (verificarStock && q > p.stock)))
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
  // Validación, cliente y precios fuera del candado: el candado solo cubre número y escritura.
  const maestro = porRif && pvProps().getProperty('PV_MAESTRO');
  let preparado = null, errorPrevio = null;
  try {
    preparado = pvPrepararRegistro(d, s, porRif);
  } catch (e) {
    errorPrevio = e;
  }
  return pvLock(() => {
    const h = pvHoja(),
      existente = pvRefPorId(h, id);
    // El UUID identifica el intento; un reintento recibe la confirmación original.
    if (existente) {
      const o = pvLeer(h, existente);
      if (
        !o.asignacion ||
        (porRif
          ? !pvRifDelRecibo(o.asignacion.documento, d.documento) || o.confirmacionRif !== d.confirmacion
          : !pvDocumentos(d.documento).includes(o.asignacion.documento) || o.asignacion.codigo !== pvCodigo(d.codigo))
      )
        pvFalla('El intento ya pertenece a otro perfil.');
      return { orden: pvRecibo(o) };
    }
    if (errorPrevio) throw errorPrevio;
    if (porRif && maestro !== pvProps().getProperty('PV_MAESTRO'))
      pvFalla('La asignación del maestro cambió. Busca el RIF de nuevo y confirma el vendedor actual.');
    const { c, responsable, pct, lineas, catalogo } = preparado;
    const ahora = new Date().toISOString();
    const { h: hStock, firma: stockDigest } = pvStockSincronizar(catalogo, false);
    const stock = pvAplicarMovimientosStock(
      hStock,
      stockDigest,
      lineas.map((l) => ({ id: l.id, delta: l.q, producto: l.producto })),
      ahora
    );
    const prop = pvProps(),
      n = Number(prop.getProperty('PV_CONSECUTIVO') || 0) + 1;
    prop.setProperty('PV_CONSECUTIVO', String(n));
    const numero = 'PV-' + String(n).padStart(6, '0');
    const o = {
      id,
      numero,
      version: 1,
      dia: pvDia(ahora),
      registrado_en: ahora,
      estado: 'enviado',
      situacion: 'Vigente',
      stockDigest,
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
    return { orden: pvRecibo(o), stock };
  });
}
function pvPrepararRegistro(d, s, porRif) {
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
    const catalogo = pvCatalogo(),
      pct = pvPct(s.descPedido, tope),
      lineas = pvLineas(s.lineas, catalogo, null, tope, false);
    return { c, responsable, pct, lineas, catalogo };
}
function pvRecibo(o) {
  const { evento, confirmacionRif, inventario, stockDigest, ...recibo } = o;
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
    const digestActual = pvProps().getProperty('PV_STOCK_DIGEST'), ahora = new Date().toISOString();
    const mismoCiclo = o.stockDigest && o.stockDigest === digestActual;
    if (d.accion === 'pv.anular') {
      if (mismoCiclo) {
        const hStock = pvLibro().getSheetByName(PV_STOCK);
        if (hStock) pvAplicarMovimientosStock(hStock, digestActual, (o.lineas || []).map((l) => ({ id: l.id, delta: -l.q, producto: l.producto })), ahora);
      }
      o.situacion = 'Anulada';
    } else {
      if (d.documento || d.codigo) {
        o.asignacion = pvBuscarCliente(d.documento, d.codigo);
        o.cliente.documento = o.asignacion.documento;
        o.cliente.nombre = o.asignacion.nombre;
      }
      if (!o.asignacion) pvFalla('Vincula el documento y código del perfil a esta orden anterior.');
      const prevLineas = new Map((o.lineas || []).map((l) => [l.id, l]));
      const nuevas = pvLineas(d.lineas, catalogo, o.lineas, 0, !mismoCiclo);
      if (mismoCiclo) {
        const { h: hStock } = pvStockSincronizar(catalogo, false);
        const deltas = [];
        for (const l of nuevas) {
          const prevQ = prevLineas.has(l.id) ? prevLineas.get(l.id).q : 0;
          if (l.q !== prevQ) deltas.push({ id: l.id, delta: l.q - prevQ, producto: l.producto });
        }
        const nuevasSet = new Set(nuevas.map((l) => l.id));
        for (const [idPrev, prev] of prevLineas)
          if (!nuevasSet.has(idPrev)) deltas.push({ id: idPrev, delta: -prev.q, producto: prev.producto });
        if (deltas.length) pvAplicarMovimientosStock(hStock, digestActual, deltas, ahora);
      }
      o.lineas = nuevas;
      o.totales = pvTotales(o.lineas, o.descPedido || 0);
      o.detalleIncompleto = false;
      delete o.inventario;
      o.cliente.nota = pvTexto(d.nota, 500);
    }
    o.version++;
    o.evento = {
      accion: o.situacion === 'Anulada' ? 'Anulación' : 'Modificación',
      fecha: ahora,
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
  if (['pv.zonasAlta', 'pv.contactoAlta'].includes(d.accion)) return { ok: true, ...pvRutaAlta(d) };
  if (d.accion === 'pv.perfilRif') return { ok: true, perfil: pvVistaRif(d.documento) };
  if (['pv.registrar', 'pv.registrarRif'].includes(d.accion)) return { ok: true, ...pvRegistrar(d) };
  if (d.accion === 'pv.asesores') return { ok: true, asesores: pvAsesores() };
  if (d.accion === 'pv.stock') return { ok: true, ...pvConsultarStock() };
  if (d.accion === 'pv.perfil') {
    const { nombre, documento, asesor, zona, sector, diaVisita } = pvPerfilElegido(d);
    return { ok: true, perfil: { nombre, documento, asesor, zona, sector: sector || null, diaVisita: diaVisita || '' } };
  }
  const consulta = ['pv.sesion', 'pv.listar', 'pv.analitica', 'pv.prepararControl', 'pv.guardarControl'].includes(d.accion);
  const a = pvSesion(d.token, !consulta);
  switch (d.accion) {
    case 'pv.sesion':
      return { ok: true, rol: a.rol, nombre: a.nombre };
    case 'pv.listar':
      return { ok: true, ...pvListar(d, a) };
    case 'pv.analitica':
      return { ok: true, ...pvAnalitica(d, a) };
    case 'pv.prepararControl':
    case 'pv.guardarControl':
      return { ok: true, ...pvControlInventario(d, a) };
    case 'pv.contactosWa': return { ok: true, ...pvGuardarContactos(d.contactos, d.compartidos) };
    case 'pv.maestro':
      return { ok: true, ...pvImportar(d.filas) };
    case 'pv.sincronizarStock':
      return pvRefrescarStock(d.commit, !!d.forzar);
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
