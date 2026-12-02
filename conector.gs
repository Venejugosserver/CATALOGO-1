/**
 * Digimarket · CONECTOR entre el catálogo (panel general) y el panel administrativo
 * Google Apps Script + Google Sheets. Guarda en una hoja de cálculo:
 *   - Prepedidos registrados por los vendedores (con su descuento de vendedor).
 *   - Descuentos: una fila por producto descontado (el histórico de descuentos).
 *   - Tasas BCV: cada tasa que se actualiza desde el panel administrativo.
 *   - Aceptaciones de Términos y Privacidad (reemplaza a consentimientos.gs).
 *
 * INSTALACIÓN (10 minutos, una sola vez):
 * 1. Crea una hoja de Google llamada "Digimarket - Conector" con la cuenta de la empresa.
 * 2. En la hoja: Extensiones > Apps Script. Borra lo que haya y pega este archivo completo.
 * 3. Guarda (icono de disquete). Implementar > Nueva implementación > Tipo: Aplicación web.
 *      Descripción: Conector Digimarket
 *      Ejecutar como: Yo (la cuenta de la empresa)
 *      Quién tiene acceso: Cualquier usuario
 *    Autoriza los permisos que pide Google.
 * 4. Copia la URL que termina en /exec y pégala en el archivo conector.js del repositorio.
 * 5. Comparte la hoja solo con las personas autorizadas (ver Política de privacidad).
 *
 * Si cambias este código: Implementar > Administrar implementaciones > Editar > Versión: Nueva.
 * Así la URL /exec no cambia.
 *
 * La lectura del historial exige la clave de los paneles (DIGIMARKET2026 o NMS2026). Aquí solo
 * se guardan sus huellas SHA-256 (en mayúsculas y sin espacios), en CLAVE_HASHES (ver README).
 */

const CLAVE_HASHES = ['ec0545d6dd7c4fde214fcd95a61682baa4899c1c7a4d304dd74a1fbe9d4e0807', '3fc6b9b6f17b6492fbd70fa8895bcf8a5e7c112b150dda0210276534285c0c5c']; // DIGIMARKET2026 y NMS2026
const VERSION = '1.1';

const HOJAS = {
  Prepedidos: ['numero', 'recibido_servidor', 'registrado_en', 'vendedor_id', 'vendedor', 'cliente', 'telefono', 'direccion', 'nota',
    'articulos', 'subtotal_usd', 'ahorro_promociones_usd', 'descuento_vendedor_usd', 'descuento_pedido_pct', 'descuento_pedido_usd',
    'descuento_total_usd', 'descuento_total_pct', 'total_usd', 'tasa_bcv', 'fecha_tasa', 'total_bs', 'descuento_total_bs',
    'lineas_json', 'dispositivo', 'id'],
  Descuentos: ['numero', 'recibido_servidor', 'registrado_en', 'vendedor_id', 'vendedor', 'cliente', 'producto_id', 'codigo', 'producto', 'marca',
    'cantidad', 'precio_catalogo_usd', 'descuento_vendedor_pct', 'precio_final_usd', 'descuento_unitario_usd', 'descuento_total_usd',
    'total_linea_usd', 'tasa_bcv', 'descuento_total_bs', 'total_linea_bs', 'id'],
  Tasas: ['recibido_servidor', 'fecha', 'tasa', 'fuente', 'id'],
  Aceptaciones: ['recibido_servidor', 'tipo', 'sitio', 'terminos_version', 'terminos_aceptado', 'privacidad_version', 'privacidad_aceptado', 'cookies_version',
    'abrio_terminos', 'abrio_privacidad', 'abrio_cookies', 'registrado_en', 'hora_local', 'zona_horaria', 'metodo', 'modo',
    'pagina', 'navegador', 'idioma', 'pantalla', 'dispositivo', 'id']
};

function doGet() {
  return respuesta({ ok: true, servicio: 'Conector Digimarket', version: VERSION });
}

function doPost(e) {
  try {
    const datos = JSON.parse(e.postData.contents);
    if (!datos || typeof datos !== 'object') return respuesta({ ok: false, error: 'solicitud no válida' });
    // Compatibilidad con el registro de aceptaciones
    if (!datos.accion && ['aceptacion', 'retiro'].includes(datos.tipo)) datos.accion = 'consentimiento';
    switch (datos.accion) {
      case 'ping': return respuesta({ ok: true, version: VERSION });
      case 'registrar': return respuesta(registrarPrepedido(datos.pedido));
      case 'consentimiento': return respuesta(guardarConsentimiento(datos));
      case 'tasa': exigirClave(datos.clave); return respuesta(guardarTasa(datos.tasa));
      case 'historial': exigirClave(datos.clave); return respuesta(leerHistorial(datos.desde, datos.hasta));
      case 'verificar': exigirClave(datos.clave); return respuesta({ ok: true });
      default: return respuesta({ ok: false, error: 'acción desconocida' });
    }
  } catch (err) {
    return respuesta({ ok: false, error: String(err && err.message || err) });
  }
}

/* ---------------- Prepedidos y descuentos ---------------- */
function registrarPrepedido(p) {
  if (!p || typeof p !== 'object' || !p.id || !Array.isArray(p.lineas) || !p.lineas.length) return { ok: false, error: 'prepedido no válido' };
  if (p.lineas.length > 300) return { ok: false, error: 'demasiadas líneas' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const hoja = obtenerHoja('Prepedidos');
    const existente = buscarPorId(hoja, String(p.id));
    if (existente) return { ok: true, numero: existente, duplicado: true };
    const props = PropertiesService.getScriptProperties();
    const n = Number(props.getProperty('consecutivo') || '0') + 1;
    props.setProperty('consecutivo', String(n));
    const numero = 'PP-' + ('00000' + n).slice(-6);
    const ahora = new Date();
    const v = p.vendedor || {}, c = p.cliente || {}, t = p.totales || {}, tasa = p.tasa || {};
    const num = x => { const r = Number(x); return isFinite(r) ? Math.round(r * 100) / 100 : 0; };
    const txt = (x, max) => String(x == null ? '' : x).slice(0, max || 200);
    hoja.appendRow([numero, ahora, txt(p.registrado_en, 40), txt(v.id, 40), txt(v.nombre, 60), txt(c.nombre, 80), txt(c.telefono, 30),
      txt(c.direccion, 200), txt(c.nota, 300), num(t.unidades), num(t.base), num(t.ahorro), num(t.vendedor), num(t.pedidoPct), num(t.pedido),
      num(t.descTotal), num(t.descTotalPct), num(t.final),
      Number(tasa.tasa) || '', txt(tasa.fecha, 12), tasa.tasa ? num(t.final * tasa.tasa) : '', tasa.tasa ? num(num(t.descTotal) * tasa.tasa) : '',
      JSON.stringify(p.lineas).slice(0, 45000), txt(p.dispositivo, 40), txt(p.id, 60)]);
    const desc = obtenerHoja('Descuentos');
    const filas = p.lineas.filter(l => Number(l.dv) > 0).map(l => {
      const unit = num(l.precioCatalogo) - num(l.precioFinal);
      const total = num(unit * num(l.q));
      return [numero, ahora, txt(p.registrado_en, 40), txt(v.id, 40), txt(v.nombre, 60), txt(c.nombre, 80), Number(l.id) || '', txt(l.codigo, 30),
        txt(l.producto, 120), txt(l.marca, 60), num(l.q), num(l.precioCatalogo), num(l.dv), num(l.precioFinal), num(unit), total,
        num(l.totalLinea), Number(tasa.tasa) || '', tasa.tasa ? num(total * tasa.tasa) : '', tasa.tasa ? num(num(l.totalLinea) * tasa.tasa) : '',
        txt(p.id, 60) + ':' + (Number(l.id) || '')];
    });
    if (filas.length) desc.getRange(desc.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);
    return { ok: true, numero: numero, recibido: ahora.toISOString() };
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- Tasas BCV ---------------- */
function guardarTasa(t) {
  if (!t || !(Number(t.tasa) > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(String(t.fecha))) return { ok: false, error: 'tasa no válida' };
  const hoja = obtenerHoja('Tasas');
  const id = String(t.fecha) + ':' + Number(t.tasa);
  if (buscarPorId(hoja, id)) return { ok: true, duplicado: true };
  hoja.appendRow([new Date(), String(t.fecha), Number(t.tasa), String(t.fuente || '').slice(0, 80), id]);
  return { ok: true };
}

/* ---------------- Historial (solo panel administrativo) ---------------- */
function leerHistorial(desde, hasta) {
  const enRango = (f) => {
    const d = f instanceof Date ? Utilities.formatDate(f, Session.getScriptTimeZone(), 'yyyy-MM-dd') : String(f).slice(0, 10);
    return (!desde || d >= desde) && (!hasta || d <= hasta);
  };
  const leer = (nombre, campoFecha) => {
    const hoja = obtenerHoja(nombre);
    if (hoja.getLastRow() < 2) return [];
    const cols = HOJAS[nombre];
    return hoja.getRange(2, 1, hoja.getLastRow() - 1, cols.length).getValues()
      .filter(r => enRango(r[cols.indexOf(campoFecha)]))
      .map(r => { const o = {}; cols.forEach((c, i) => { o[c] = r[i] instanceof Date ? r[i].toISOString() : r[i]; }); return o; });
  };
  const prepedidos = leer('Prepedidos', 'recibido_servidor').map(o => { delete o.lineas_json; return o; });
  return { ok: true, prepedidos: prepedidos, descuentos: leer('Descuentos', 'recibido_servidor'), tasas: leer('Tasas', 'fecha') };
}

/* ---------------- Aceptaciones ---------------- */
function guardarConsentimiento(datos) {
  if (!['aceptacion', 'retiro'].includes(datos.tipo) || !datos.id) return { ok: false, error: 'registro no válido' };
  const hoja = obtenerHoja('Aceptaciones');
  if (buscarPorId(hoja, String(datos.id))) return { ok: true, duplicado: true };
  hoja.appendRow(HOJAS.Aceptaciones.map(c => c === 'recibido_servidor' ? new Date() : String(datos[c] == null ? '' : datos[c]).slice(0, 500)));
  return { ok: true };
}

/* ---------------- Utilidades ---------------- */
function exigirClave(clave) {
  const norm = String(clave || '').toUpperCase().replace(/\s+/g, '');
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, norm, Utilities.Charset.UTF_8);
  const hex = bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
  if (CLAVE_HASHES.indexOf(hex) < 0) throw new Error('clave incorrecta');
}
function obtenerHoja(nombre) {
  const libro = SpreadsheetApp.getActiveSpreadsheet();
  let hoja = libro.getSheetByName(nombre);
  if (!hoja) {
    hoja = libro.insertSheet(nombre);
    hoja.appendRow(HOJAS[nombre]);
    hoja.setFrozenRows(1);
    hoja.getRange(1, 1, 1, HOJAS[nombre].length).setFontWeight('bold');
  }
  return hoja;
}
function buscarPorId(hoja, id) {
  const ultima = hoja.getLastRow();
  if (ultima < 2) return null;
  const cols = HOJAS[hoja.getName()];
  const col = cols.indexOf('id') + 1;
  const ids = hoja.getRange(2, col, ultima - 1, 1).getValues();
  for (let i = ids.length - 1; i >= 0; i--) {
    if (String(ids[i][0]) === id) return cols[0] === 'numero' ? hoja.getRange(i + 2, 1).getValue() : true;
  }
  return null;
}
function respuesta(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
