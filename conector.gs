/**
 * Digimarket · CONECTOR entre el catálogo (panel general) y el panel administrativo
 * Google Apps Script + Google Sheets. Guarda en una hoja de cálculo:
 *   - Prepedidos registrados por los vendedores (con su descuento de vendedor).
 *   - Descuentos: una fila por producto descontado (el histórico de descuentos).
 *   - Tasas BCV: cada tasa que se actualiza desde el panel administrativo.
 *   - Aceptaciones de Términos y Privacidad (reemplaza a consentimientos.gs).
 *
 * Instalar Conector, Pedidos y Cifrado según pedidos-servidor/INSTALACION.md.
 * El historial privado exige PV_ADMIN. La clave antigua solo se usa para la tasa.
 */

const CLAVE_HASHES = ['3fc6b9b6f17b6492fbd70fa8895bcf8a5e7c112b150dda0210276534285c0c5c']; // NMS2026, la clave del panel administrativo
const VERSION = '2.2';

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
    if (String(datos.accion).startsWith('pv.')) return respuesta(pvAccion(datos));
    switch (datos.accion) {
      case 'ping': return respuesta({ ok: true, version: VERSION });
      case 'registrar': return respuesta({ ok: false, error: 'Actualiza el catálogo y vincula el pedido al documento del cliente.' });
      case 'consentimiento': return respuesta(guardarConsentimiento(datos));
      case 'tasa': exigirClave(datos.clave); return respuesta(guardarTasa(datos.tasa));
      case 'historial': pvSesion(datos.clave, true); return respuesta(leerHistorial(datos.desde, datos.hasta));
      case 'verificar': exigirClave(datos.clave); return respuesta({ ok: true });
      case 'refrescarStock': exigirClave(datos.clave); return respuesta(pvRefrescarStock(datos.commit, false));
      default: return respuesta({ ok: false, error: 'acción desconocida' });
    }
  } catch (err) {
    return respuesta({ ok: false, error: String(err && err.message || err) });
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
  return pvEstadisticas(desde,hasta,prepedidos,leer('Descuentos','recibido_servidor'),leer('Tasas','fecha'));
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
  const libro = pvLibro();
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
