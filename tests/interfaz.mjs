// npm install --no-save --no-package-lock linkedom@0.18.15
// node --test tests/interfaz.mjs
import { parseHTML } from 'linkedom/worker';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setTimeout as pausa } from 'node:timers/promises';
import XLSX from '../xlsx.full.min.js';

const leer = ruta => readFileSync(new URL('../' + ruta, import.meta.url), 'utf8');
const item = { id: 8, producto: 'ACEITE 1L', codigo: 'G8', modulo: 'B', marca: 'Marca', stock: 25, precio: 10 };
const otro = { ...item, id: 9, producto: 'JUGO', codigo: '', marca: 'Otras' };
const oculto = { ...item, id: 10, producto: 'OCULTO', codigo: 'G10', oculto: true, destacado: true, descuento: 45 };
function almacen(datos = {}) {
  return { datos, getItem: k => datos[k] ?? null, setItem: (k, v) => { datos[k] = v; }, removeItem: k => { delete datos[k]; } };
}
async function pagina({ admin = false, articulos = [item, otro, oculto], datos = {}, local = almacen(), vista = true, url = '', remoto } = {}) {
  const { document, Event, HTMLElement, HTMLSelectElement } = parseHTML(leer(admin ? 'admin.html' : 'index.html'));
  // LinkeDOM carece de algunas propiedades de los formularios y del motor de diseño.
  HTMLElement.prototype.scrollIntoView = () => {};
  if (!Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set) {
    Object.defineProperty(HTMLSelectElement.prototype, 'value', { configurable: true,
      get() { return this.querySelector('option[selected], option:checked')?.value ?? this.firstElementChild?.value; },
      set(valor) { for (const op of this.options) op.toggleAttribute('selected', op.value === valor); } });
  }
  const $ = sel => document.querySelector(sel);
  document.activeElement = document.body;
  if (admin) $('#excelProductos').files = [];
  const escritorio = { matches: vista, addEventListener(_, fn) { this.cambiar = fn; } };
  const ctx = {
    document, console, crypto, URL, URLSearchParams, TextEncoder, TextDecoder, atob, AbortController, XLSX,
    location: new URL('http://localhost/' + url), history: { replaceState() {}, pushState() {} },
    setTimeout: (f, ms) => setTimeout(f, ms).unref(), clearTimeout, clearInterval,
    addEventListener() {}, scrollTo() {}, matchMedia: q => q.includes('min-width') ? escritorio :
      { matches: q.includes('reduced-motion'), addEventListener() {} },
    PVLocal: { leer: async () => null, guardar: async () => {} }, localStorage: local,
    sessionStorage: almacen(admin ? { vj_paso_admin: '1', vj_admin_rol: 'inventario', vj_admin_k: 'prueba' } : {}),
    fetch: async (ruta, opciones) => {
      if (ruta.startsWith('https:')) return remoto ? remoto(ruta, opciones) : { ok: false };
      const clave = ruta.split('?')[0];
      const contenido = { 'precios.json': articulos, 'tasa.json': { fecha: '2026-12-23', tasa: 948.97 }, ...datos }[clave] ?? [];
      return new Response(JSON.stringify(contenido));
    }
  };
  ctx.window = ctx;
  for (const ruta of ['comun.js', admin ? 'admin.js' : 'tienda.js']) runInNewContext(leer(ruta), ctx, { filename: ruta });
  await pausa(50);
  const evento = (sel, tipo, valor) => {
    const campo = $(sel);
    assert.ok(campo, sel);
    if (typeof valor === 'boolean') campo.checked = valor;
    else if (valor != null) campo.value = valor;
    campo.dispatchEvent(new Event(tipo, { bubbles: true }));
  };
  return { $, evento, escritorio, local, click: sel => evento(sel, 'click') };
}
test('Ocultos, promociones, búsqueda, filtros persistentes, móvil y descuento efectivo', async () => {
  const datos = {
    'promociones.json': [{ id: 'especial', productos: [8, 10], descuento: 12.5 }, { id: 'oculta', productos: [10] }],
    'especiales.json': [{ producto: 10, descuento: 50 }]
  };
  const { $, local, evento, click, escritorio } = await pagina({ datos, url: '?p=10' });
  assert.equal($('#totalProductos').textContent, '2');
  assert.equal($('[data-id="10"], [data-promo="oculta"], #hojaDetalle.abierta, .tarjeta .stock'), null);
  assert.equal($('#seccionEspeciales').hidden, true);
  assert.equal($('#grid [data-id="8"] .descuento-tarjeta').textContent, '12,5% de descuento');
  assert.equal($('#grid [data-id="9"] .descuento-tarjeta'), null);
  assert.equal($('#tasaChip').textContent, '(tipo de cambio oficial bcv): Bs. 948,97 por $ al 23/12/2026');
  click('#grid [data-id="8"] [data-accion="agregar"]');
  assert.equal($('#grid .en-pedido').textContent, '1 en tu pedido');
  assert.equal($('#grid .stock'), null);
  click('#abrirFiltros');
  assert.equal($('#filtrosLateral').hidden, true);
  assert.equal($('#abrirFiltros').getAttribute('aria-expanded'), 'false');
  assert.equal((await pagina({ local })).$('#filtrosLateral').hidden, true);
  escritorio.matches = false; escritorio.cambiar();
  click('#abrirFiltros');
  assert.ok($('#hojaFiltros.abierta [data-f-disp]'));
  escritorio.matches = true; escritorio.cambiar();
  click('#abrirFiltros');
  assert.equal($('#filtrosLateral').hidden, false);
  evento('#buscar', 'input', 'OCULTO');
  await pausa(140);
  assert.equal($('#totalResultados').textContent, 'Sin resultados');
});
test('La consulta BCV conserva la tarjeta y la cantidad elegida', async () => {
  let completar;
  const respuesta = new Promise(r => { completar = r; });
  const { $, evento } = await pagina({ datos: { 'tasa.json': { fecha: '2026-01-02', tasa: 123.45 } }, remoto: () => respuesta });
  const campo = $('#grid .cantidad input');
  evento('#grid .cantidad input', 'input', '4');
  completar(new Response(JSON.stringify({ promedio: 948.97, fechaActualizacion: '2026-12-23' })));
  await pausa(20);
  assert.equal($('#grid .cantidad input'), campo);
  assert.equal(campo.value, '4');
  assert.equal($('#tasaChip').textContent, '(tipo de cambio oficial bcv): Bs. 948,97 por $ al 23/12/2026');
});
async function cargar({ $, evento, click }, filas, modo = 'actualizar') {
  click('[data-tab="importar"]');
  for (const radio of $('#tab-importar').querySelectorAll('[name="modoImport"]')) radio.toggleAttribute('checked', radio.value === modo);
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(filas), 'Inventario');
  $('#excelProductos').files = [{ arrayBuffer: async () => XLSX.write(libro, { type: 'array', bookType: 'xlsx' }) }];
  evento('#excelProductos', 'change');
  await pausa(40);
  assert.ok($('#aplicarImport'), $('#vistaImport').textContent);
}
test('Excel conserva la ficha por módulo y código o nombre original sin código', async () => {
  const app = await pagina({ admin: true });
  const { $, click, evento, local } = app;
  evento('#filasProductos [data-id="8"] [data-campo="oculto"]', 'change', true);
  click('[data-tab="descripciones"]');
  evento('[data-id="8"] [data-comercial]', 'input', 'Aceite de cocina');
  evento('[data-id="8"] [data-descripcion]', 'input', 'Texto para el cliente');
  evento('[data-id="9"] [data-comercial]', 'input', 'Jugo natural');
  const filas = [['Módulo', 'Código', 'Productos', 'Descripción', 'Marca', 'Precio', 'Stock'],
    ['B', 'G8', 'ACEITE 1000 ML', 'Texto original', 'Marca', 5, 20],
    ['B', '', 'JUGO', 'Naranja', 'Otras', 2, 28]];
  for (let i = 0; i < 2; i++) {
    await cargar(app, filas);
    assert.match($('#vistaImport').textContent, /Textos personalizados que se conservan \(2\)/);
    click('#aplicarImport');
  }
  await pausa(150);
  const { productos } = JSON.parse(Object.values(local.datos).find(v => v.includes('"productos"')));
  assert.equal(productos.length, 3);
  const aceite = productos.find(p => p.id === 8);
  assert.equal(aceite.oculto, true);
  assert.equal(aceite.producto, 'Aceite de cocina');
  assert.equal(aceite.nombreAlmacen, 'ACEITE 1000 ML');
  assert.equal(aceite.descripcionAlmacen, 'Texto original');
  assert.equal(aceite.descripcion, 'Texto para el cliente');
  assert.equal(aceite.stock, 20);
  assert.equal(productos.find(p => p.id === 9).producto, 'Jugo natural');
  assert.equal(productos.find(p => p.id === 9).descripcion, 'Naranja');
  click('[data-tab="descripciones"]');
  click('[data-id="8"] [data-restaurar-textos]');
  click('[data-tab="productos"]');
  assert.equal($('#filasProductos [data-id="8"] [data-campo="producto"]').value, 'ACEITE 1000 ML');
  click('[data-rapido="ocultos"]');
  evento('#filasProductos [data-id="8"] [data-sel]', 'change', true);
  click('[data-lote="mostrar"]');
  assert.equal($('#filasProductos [data-id="8"]'), null);
});
test('Una coincidencia dudosa bloquea las bajas de una carga completa', async () => {
  const app = await pagina({ admin: true, articulos: [item, { ...item, id: 18, modulo: 'C' }] });
  await cargar(app, [['Código', 'Descripción', 'Stock'], ['G8', 'ACEITE 1L', 5]], 'agotar');
  assert.match(app.$('#vistaImport').textContent, /Código repetido/);
  assert.ok(app.$('#aplicarImport').hasAttribute('disabled'));
});
test('El inventario completo conserva las asociaciones tras una segunda carga de Excel', async () => {
  const articulos = JSON.parse(leer('precios.json'));
  const app = await pagina({ admin: true, articulos });
  const filas = [['Módulo', 'Código', 'Productos', 'Unidad', 'Stock', 'Precio', 'Unidad de Negocio', 'Sublínea'],
    ...articulos.map(p => [p.modulo, p.codigo, p.nombreAlmacen || p.producto, p.unidadAlmacen || p.unidad,
      p.stock, p.precio, p.marca, p.sublinea])];
  await cargar(app, filas, 'agotar');
  const vista = app.$('#vistaImport');
  const cifras = [...vista.querySelectorAll('.resumen-import b')].map(b => Number(b.textContent));
  assert.equal(cifras[0], articulos.length);
  assert.ok(cifras.slice(1).every(n => n === 0), vista.textContent.slice(0, 1000));
  assert.equal(app.$('#aplicarImport').hasAttribute('disabled'), false);
});
test('Navegación en el catálogo publicado sin cargar más de 60 tarjetas por página', async () => {
  const articulos = JSON.parse(leer('precios.json'));
  const { $, click, evento } = await pagina({ articulos });
  const visibles = articulos.filter(p => !p.oculto);
  assert.equal($('#grid').children.length, Math.min(60, visibles.length));
  if (visibles.length < 61) return;
  const tiempos = [];
  for (let n = 0; n < 20; n++) {
    const inicio = performance.now();
    click('#paginacion [aria-label="Página ' + (n % 2 ? 'anterior' : 'siguiente') + '"]');
    tiempos.push(performance.now() - inicio);
    assert.equal($('#paginacion [aria-current]').textContent, n % 2 ? '1' : '2');
  }
  tiempos.sort((a, b) => a - b);
  console.log('Paginación DOM, sin pintura, p95 de 20 cambios (ms)', tiempos[18].toFixed(1));
  evento('#buscar', 'input', visibles[0].producto);
  await pausa(140);
  assert.ok($('#grid [data-id="' + visibles[0].id + '"]'));
});
test('La publicación simulada conserva la foto remota junto con la visibilidad y los textos', async () => {
  const articulos = [{ ...item, descripcion: 'De origen', descripcionAlmacen: 'De origen' }];
  const foto = 'img/productos/nueva.webp';
  const blobs = [];
  const remoto = (ruta, opciones) => {
    const responder = x => new Response(JSON.stringify(x));
    if (ruta.endsWith('/git/ref/heads/main')) return responder({ object: { sha: 'base' } });
    if (ruta.endsWith('/git/commits/base')) return responder({ tree: { sha: 'arbol' } });
    if (ruta.endsWith('/git/trees/arbol?recursive=1'))
      return responder({ tree: [{ path: 'precios.json', type: 'blob', sha: 'remoto' }] });
    if (ruta.endsWith('/git/blobs/remoto')) {
      const texto = JSON.stringify([{ ...articulos[0], imagen: foto }]);
      return responder({ content: Buffer.from(texto).toString('base64') });
    }
    if (ruta.endsWith('/git/blobs')) blobs.push(JSON.parse(opciones.body).content);
    return responder({ sha: 'local' });
  };
  const { $, evento, click, local } = await pagina({ admin: true, articulos, remoto });
  local.setItem('vj_cfg', JSON.stringify({ owner: 'prueba', repo: 'ficticio' }));
  local.setItem('vj_token', 'simulado');
  evento('#filasProductos [data-sel]', 'change', true);
  click('[data-lote="ocultar"]');
  click('[data-tab="descripciones"]');
  evento('[data-comercial]', 'input', 'Aceite para cocinar');
  evento('[data-descripcion]', 'input', 'Botella de un litro');
  click('#btnPublicar');
  click('#confirmarPublicar');
  await pausa(100);
  assert.match($('#cuerpoPublicar').textContent, /Publicado/);
  const [prod] = JSON.parse(blobs[0]);
  assert.equal(prod.imagen, foto);
  assert.equal(prod.oculto, true);
  assert.equal(prod.nombreAlmacen, item.producto);
  assert.equal(prod.producto, 'Aceite para cocinar');
  assert.equal(prod.descripcionAlmacen, 'De origen');
  assert.equal(prod.descripcion, 'Botella de un litro');
});
test('La columna Descripción por sí sola identifica el nombre de inventario y permite volver a mostrar', async () => {
  const app = await pagina({ admin: true, articulos: [{ ...otro, oculto: true, producto: 'Jugo natural', nombreAlmacen: 'JUGO' }] });
  await cargar(app, [['Módulo', 'Descripción', 'Marca', 'Precio', 'Stock'], ['B', 'JUGO', 'Otras', 5, 14]]);
  assert.match(app.$('#vistaImport').textContent, /Textos personalizados que se conservan \(1\)/);
  app.click('#aplicarImport');
  app.click('[data-tab="productos"]');
  app.evento('[data-campo="oculto"]', 'change', false);
  await pausa(160);
  const { productos } = JSON.parse(Object.values(app.local.datos).find(v => v.includes('"productos"')));
  assert.equal(productos.length, 1);
  assert.equal(productos[0].stock, 14);
  assert.equal(productos[0].oculto, undefined);
  const publica = await pagina({ articulos: productos, url: '?q=JUGO' });
  assert.equal(publica.$('#grid .nombre').textContent, 'Jugo natural');
});
