// npm install --no-save --no-package-lock linkedom@0.18.15
// node --test tests/interfaz.mjs
import { parseHTML } from 'linkedom/worker';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { setTimeout as pausa } from 'node:timers/promises';
import XLSX from '../xlsx.full.min.js';
import { entorno } from './pedidos.test.cjs';

const leer = ruta => readFileSync(new URL('../' + ruta, import.meta.url), 'utf8');
const item = { id: 8, producto: 'ACEITE 1L', codigo: 'G8', modulo: 'B', marca: 'Marca', stock: 25, precio: 10 };
const otro = { ...item, id: 9, producto: 'JUGO', codigo: '', marca: 'Otras' };
const oculto = { ...item, id: 10, producto: 'OCULTO', codigo: 'G10', oculto: true, destacado: true, descuento: 45 };
function almacen(datos = {}) {
  return { datos, getItem: k => datos[k] ?? null, setItem: (k, v) => { datos[k] = v; }, removeItem: k => { delete datos[k]; } };
}
function prepararDOM(HTMLElement,HTMLSelectElement) {
  // LinkeDOM carece de algunas propiedades de los formularios y del motor de diseño.
  HTMLElement.prototype.scrollIntoView = () => {};
  if (!Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set) {
    Object.defineProperty(HTMLSelectElement.prototype, 'value', { configurable: true,
      get() { return this.querySelector('option[selected], option:checked')?.value ?? this.firstElementChild?.value; },
      set(valor) { for (const op of this.options) op.toggleAttribute('selected', op.value === valor); } });
  }
}
async function pagina({ admin = false, articulos = [item, otro, oculto], datos = {}, local = almacen(), vista = true, url = '', remoto } = {}) {
  const { document, Event, HTMLElement, HTMLSelectElement } = parseHTML(leer(admin ? 'admin.html' : 'index.html'));
  prepararDOM(HTMLElement,HTMLSelectElement);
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
  for (const ruta of (admin ? ['comun.js','admin.js'] : ['comun.js','visitas.js','tienda.js']))
    runInNewContext(leer(ruta), ctx, { filename: ruta });
  await pausa(50);
  const evento = (sel, tipo, valor) => {
    const campo = $(sel);
    assert.ok(campo, sel);
    if (typeof valor === 'boolean') campo.checked = valor;
    else if (valor != null) campo.value = valor;
    campo.dispatchEvent(new Event(tipo, { bubbles: true }));
  };
  return { $, evento, escritorio, local, ctx, click: sel => evento(sel, 'click') };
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
test('El catálogo general queda sin encabezado al cargar y al limpiar la búsqueda', async () => {
  const { $, evento, click } = await pagina();
  const titulo = $('#tituloListado');
  assert.equal(titulo.parentElement.hidden, true);
  assert.equal(titulo.textContent, '');
  assert.ok($('#grid .tarjeta'));
  evento('#buscar', 'input', 'OCULTO');
  await pausa(140);
  assert.equal(titulo.parentElement.hidden, false);
  assert.equal(titulo.textContent, 'Resultados para “OCULTO”');
  assert.equal($('#grid [data-limpiar]').textContent, 'Limpiar filtros');
  click('#grid [data-limpiar]');
  assert.equal(titulo.parentElement.hidden, true);
  assert.equal(titulo.textContent, '');
  assert.ok($('#grid .tarjeta'));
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
async function publicarPromocionEliminada(accion, falla = false) {
  const escrituras = [], blobs = new Map(), tree = [];
  const remoto = (ruta, opciones) => {
    if (opciones.method && opciones.method !== 'GET') escrituras.push(ruta);
    const responder = x => new Response(JSON.stringify(x));
    if (falla) return new Response('{"message":"Sin conexión"}', {status:503});
    if (ruta.endsWith('/git/ref/heads/main')) return responder({object:{sha:'base'}});
    if (ruta.endsWith('/git/commits/base')) return responder({tree:{sha:'arbol'}});
    if (ruta.endsWith('/git/trees/arbol?recursive=1')) return responder({tree});
    const texto = blobs.get(ruta.split('/').pop());
    if (texto) return responder({content:Buffer.from(texto).toString('base64')});
    throw new Error('Solicitud no esperada en la prueba de sincronización');
  };
  const datos = {'promociones.json':[{id:'mes',titulo:'Descuento del mes',productos:[8]}]};
  const app = await pagina({admin:true,articulos:[item],datos,remoto});
  const { $, ctx, local, click } = app;
  const esperar = async condicion => {
    for (let n = 0; n < 100 && !condicion(); n++) await pausa(20);
    assert.ok(condicion(), $('#cuerpoPublicar').textContent);
  };
  await esperar(() => $('[data-pr="'+accion+'"]'));
  const prod = ctx.VJ.normalizarInventario([item]).productos;
  for (const [path, texto] of [['precios.json',JSON.stringify(prod,null,1)+'\n'],['promociones.json','[]\n']]) {
    const sha = await ctx.VJ.shaGitBlob(texto);
    tree.push({path,sha,type:'blob'});
    blobs.set(sha,texto);
  }
  local.setItem('vj_cfg',JSON.stringify({owner:'prueba',repo:'ficticio'}));
  local.setItem('vj_token','simulado');
  ctx.confirm = () => true;
  click('[data-tab="promociones"]');
  click('[data-pr="'+accion+'"]');
  await esperar(() => local.getItem('vj_borrador_inventario'));
  click('#btnPublicar');
  click('#confirmarPublicar');
  await esperar(() => $('#pasosPublicar .fallo') || $('#estadoCambios').textContent === 'Al día con GitHub');
  assert.deepEqual(escrituras,[]);
  return app;
}
test('Si la promoción ya fue eliminada en GitHub, sincroniza sin escribir ni pedir reintentar', async () => {
  const { $, local } = await publicarPromocionEliminada('borrar');
  assert.equal($('#estadoCambios').textContent,'Al día con GitHub',$('#pasosPublicar').textContent);
  assert.equal($('#btnDeshacer').hidden,true);
  assert.equal(local.getItem('vj_borrador_inventario'),null);
  assert.equal($('#pasosPublicar .fallo, #confirmarPublicar'),null);
  assert.match($('#cuerpoPublicar').textContent,/Ya estaba al día/);
  assert.doesNotMatch($('#cuerpoPublicar').textContent,/Creando la publicación|Actualizando la rama|Publicado\./);
  assert.match($('#piePublicar').textContent,/Listo/);
});
test('Una edición sobre una promoción eliminada en GitHub conserva el borrador y advierte del conflicto', async () => {
  const { $, local } = await publicarPromocionEliminada('activar');
  assert.match($('#cuerpoPublicar').textContent,/Conservamos tu borrador/);
  assert.match($('#estadoCambios').textContent,/Sin publicar/);
  assert.ok(local.getItem('vj_borrador_inventario'));
});
test('Si GitHub no responde correctamente se mantiene Reintentar y el borrador', async () => {
  const { $, local } = await publicarPromocionEliminada('borrar',true);
  assert.equal($('#confirmarPublicar').textContent,'Reintentar');
  assert.ok($('#pasosPublicar .fallo'));
  assert.ok(local.getItem('vj_borrador_inventario'));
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

test('El catálogo solo ofrece Admin y Mi pedido. El enlace anterior redirige sin mostrar el formulario', async () => {
  const { $ } = await pagina();
  assert.equal($('.nav-acciones').querySelectorAll('button, a').length,2);
  assert.ok($('#abrirAdmin') && $('#abrirCarrito'));
  assert.doesNotMatch(leer('index.html') + leer('tienda.js'), /pedidos-vendedores|pedidos vendedores/i);
  const vieja = parseHTML(leer('pedidos-vendedores.html')).document;
  assert.equal(vieja.querySelector('meta[http-equiv="refresh"]').getAttribute('content'),'0;url=admin.html');
  assert.equal(vieja.querySelector('form, input, script, iframe'),null);
  assert.doesNotMatch(leer('admin.html'), /pedidos-vendedores\.html/);
});

test('Inventario incluye Pedidos vendedores y abre una única sesión privada independiente', async () => {
  const { $, click } = await pagina({ admin:true });
  const marco = $('#panelPedidos');
  assert.equal($('[data-tab="pedidos"]').hidden, false);
  assert.equal(marco.hasAttribute('srcdoc'), false);
  click('[data-tab="pedidos"]');
  assert.equal($('#tab-pedidos').hidden, false);
  const interno = parseHTML(marco.getAttribute('srcdoc')).document;
  assert.ok(interno.querySelector('#accesoPV'));
  assert.ok(interno.querySelector('script[src^="pedidos-vendedores.js"]'));
  assert.equal(marco.hasAttribute('src'),false);
  click('[data-tab="maestro"]');
  assert.equal($('#tab-pedidos').hidden, true);
  click('#pvIrPedidos');
  assert.equal($('#tab-pedidos').hidden, false);
  assert.equal($('#panelPedidos'), marco);
});

async function importarVisitas(filas, nombre = 'MAESTRO CLIENTES', preparar = () => {}) {
  const app = await pagina({admin:true});
  const { $, evento, ctx } = app;
  ctx.confirm = () => true;
  ctx.VJ.conector = async (accion, datos) => {
    assert.equal(accion, 'pv.maestro');
    app.guardados = datos.filas;
    return { total:datos.filas.length, sinCodigo:0 };
  };
  for (const f of ['visitas.js','maestro-clientes.js']) runInNewContext(leer(f), ctx, { filename:f });
  const libro = XLSX.utils.book_new();
  const hoja = XLSX.utils.aoa_to_sheet(filas);
  preparar(hoja);
  XLSX.utils.book_append_sheet(libro, hoja, nombre);
  $('#pvArchivo').files = [{ arrayBuffer: async () => XLSX.write(libro, { type:'array', bookType:'xlsx' }) }];
  $('#pvClaveAdmin').value = 'ejemplo-local';
  evento('#pvArchivo','change');
  await pausa(25);
  return app;
}
const cabVisita = [null, 'RIF', 'CODIGO CLIENTE', 'CLIENTE', 'ZONA', 'ASESOR ACTUAL', 'VISITA', 'Día de visita'];
const cliente = (n,d) => [null, 'J000000'+n, 'C'+n, 'Cliente '+n, 'Zona', 'Asesor', 'Viernes', d];
test('El maestro filtrado mantiene la fila de H y los clientes ocultos con los dos nombres de hoja', async () => {
  const filas = [];
  filas[3] = ['RIF','CLIENTE','RUTA','VENDEDOR STMA','SUPERVISOR','ASESOR ACTUAL','ASESOR ESPEJO','DIA DE VISITA','TIPO DE CLIENTE','OBS','ZONA','CODIGO CLIENTE'];
  filas[4] = ['J000000100','Cliente A','R1','','','Asesor A','-','JUEVES','','','Zona A','A01'];
  filas[1441] = ['J000000101','Cliente B','R2','','','Asesor B','-','MARTES','','','Zona B','B01'];
  for (const nombre of ['MAESTRO CLIENTES','MAESTRO DE CLIENTES']) {
    const app = await importarVisitas(filas, nombre, hoja => {
      hoja['!autofilter'] = {ref:'A4:L1442'};
      hoja['!rows'] = [];
      hoja['!rows'][4] = {hidden:true};
    });
    const { $, evento, click } = app;
    assert.equal($('#pvColVisita').value,'7',$('#pvResultado').textContent);
    evento('#pvRifVisita','input',filas[1441][0]);
    assert.match($('#pvDiaExcel').textContent,/H1442.*MARTES.*Martes/);
    click('#pvImportar');
    await pausa(20);
    assert.deepEqual(Array.from(app.guardados,r=>r.diaVisita), ['Jueves','Martes']);
  }
});
test('La H física gana sobre VISITA incluso con A vacía, título anterior, tildes y varios días', async () => {
  const app = await importarVisitas([[null,'Título'], cabVisita, cliente(1,'mié.'),cliente(2,'Lun / sáb, Lun'),cliente(3,'')]);
  const { $, evento, click } = app;
  assert.equal($('#pvColVisita').value,'7', $('#pvResultado').textContent);
  assert.match($('#pvVistaVisita').textContent,/Columna H.*2 con visita · 1 sin asignar.*filas 5/);
  assert.match($('#pvDiasMaestro').textContent,/Miércoles · 1/);
  assert.equal($('#pvImportar').disabled,true);
  evento('#pvSinVisita','change',true);
  assert.equal($('#pvImportar').disabled,false);
  click('#pvImportar');
  await pausa(25);
  assert.deepEqual(Array.from(app.guardados,r=>r.diaVisita), ['Miércoles','Lunes, Sábado','']);
  assert.ok(app.guardados.every(r=>!('fila' in r)));
  assert.equal($('#pvVisitas').hidden,true);
});
test('La vista previa pide confirmar a qué día corresponde cada número y advierte si cambia H', async () => {
  const app = await importarVisitas([cabVisita,cliente(4,1),cliente(5,7)]);
  const { $,evento } = app;
  assert.equal($('#pvImportar').disabled,true);
  assert.match($('#pvVistaVisita').textContent,/2 con formato no reconocido/);
  evento('#pvFormatoVisita','change','lun1');
  assert.match($('#pvDiasMaestro').textContent,/Lunes · 1.*Domingo · 1/);
  assert.equal($('#pvImportar').disabled,false);
  evento('#pvFormatoVisita','change','dom1');
  assert.match($('#pvDiasMaestro').textContent,/Sábado · 1.*Domingo · 1/);
  const otra = await importarVisitas([[...cabVisita.slice(0,7),'RUTA'],cliente(1,'R-1')]);
  assert.equal(otra.$('#pvColVisita').value,'6');
  assert.match(otra.$('#pvVistaVisita').textContent,/Se esperaba.*columna H/);
  assert.match(otra.$('#pvDiasMaestro').textContent,/Viernes · 1/);
});
test('Admin compara la celda física del Excel con el día activo y vuelve a comprobar al activar', async () => {
  const { $, evento, click, ctx } = await importarVisitas([[null,'Título'], cabVisita, cliente(101,'Mié / Sáb')]);
  const servidor = entorno();
  const documento = cliente(101)[1];
  servidor.call({accion:'pv.maestro',token:servidor.admin,filas:[{documento,codigo:'C101',nombre:'Cliente',zona:'Zona',asesor:'Asesor',diaVisita:''}]});
  const consultas = [];
  ctx.VJ.conector = async (accion,datos) => {
    if (accion === 'pv.maestro') return servidor.call({accion,filas:datos.filas,token:servidor.admin});
    assert.equal(accion,'pv.perfilRif');
    assert.deepEqual(Object.keys(datos),['documento']);
    consultas.push(datos.documento);
    return servidor.call({accion,...datos});
  };
  evento('#pvRifVisita','input','J-00000010-1');
  assert.match($('#pvDiaExcel').textContent,/H3.*Mié \/ Sáb.*Miércoles, Sábado/);
  assert.equal(consultas.length,0);
  click('#pvVerificarVisita');
  await pausa(20);
  assert.match($('#pvDiaActivo').textContent,/Sin asignar/);
  assert.match($('#pvComparacion').textContent,/no coinciden/i);
  click('#pvImportar');
  await pausa(35);
  assert.deepEqual(consultas,[documento,documento]);
  assert.match($('#pvDiaActivo').textContent,/Miércoles, Sábado/);
  assert.match($('#pvComparacion').textContent,/^Coinciden/);
  assert.equal($('#pvArchivo').value,'');
});
test('La comprobación avisa si el día es numérico o está vacío y descarta respuestas de otro RIF', async () => {
  const { $, evento, click, ctx } = await importarVisitas([cabVisita, cliente(101,3),cliente(102,'')]);
  let responder;
  ctx.VJ.conector = () => new Promise(ok => { responder=ok; });
  evento('#pvRifVisita','input',cliente(101)[1]);
  assert.match($('#pvDiaExcel').textContent,/H2.*3.*formato/i);
  evento('#pvFormatoVisita','change','lun1');
  assert.match($('#pvDiaExcel').textContent,/H2.*Miércoles/);
  click('#pvVerificarVisita');
  evento('#pvRifVisita','input',cliente(102)[1]);
  responder({perfil:{diaVisita:'Lunes'}});
  await pausa(15);
  assert.doesNotMatch($('#pvDiaActivo').textContent,/Lunes/);
  assert.match($('#pvDiaExcel').textContent,/H3.*vacía/i);
  evento('#pvRifVisita','input',cliente(103)[1]);
  assert.match($('#pvDiaExcel').textContent,/no se encontró/i);
});
test('La nota lleva los días de H desde el Excel hasta el borrador, confirmación, copia e imagen', async t => {
  const maestro = await importarVisitas([cabVisita, cliente(101,'Mié / Sáb')]);
  maestro.click('#pvImportar');
  await pausa(25);
  const servidor = entorno();
  servidor.call({accion:'pv.maestro',token:servidor.admin,filas:maestro.guardados});
  const { $, evento, click, ctx } = await pagina({articulos:[servidor.productosPrueba[0]]});
  let texto, imagen;
  ctx.VJContactoZona = {montar(){}};
  let primeraConsulta = true;
  ctx.VJ.conector = async (accion,datos) => {
    if (accion === 'pv.perfilRif' && primeraConsulta) {
      primeraConsulta = false;
      return { perfil: {nombre:'Cliente', asesor:'Asesor', diaVisita:'', habilitado:true, confirmacion:'anterior'} };
    }
    return servidor.call({accion,...datos});
  };
  ctx.navigator = {clipboard:{writeText:async t=>{texto=t;}}};
  ctx.html2canvas = async cap => {
    imagen = cap.textContent;
    return {toDataURL:()=> 'data:image/png;base64,'};
  };
  const { Event } = ctx.document.defaultView;
  const crear = ctx.document.createElement.bind(ctx.document);
  t.mock.method(ctx.document,'createElement', (nombre, ...args) => {
    const el = crear(nombre, ...args);
    if (nombre === 'dialog') el.showModal = () => { el.open = true; };
    return el;
  });
  click('#grid [data-id="1"] [data-accion="agregar"]');
  click('#abrirCarrito');
  evento('[data-cliente="documento"]','input',cliente(101)[1]);
  await pausa(280);
  const visita = 'Día de visita: Miércoles, Sábado';
  assert.ok($('#confirmarVendedorRif'),$('#perfilMaestro').textContent);
  assert.match($('#perfilMaestro').textContent,/Sin asignar/);
  evento('#confirmarVendedorRif','change',true);
  click('#actualizarVisita');
  await pausa(25);
  assert.match($('#perfilMaestro').textContent,/Miércoles, Sábado/);
  assert.equal($('#confirmarVendedorRif').checked,false);
  click('[data-pedido="copiar"]');
  assert.ok(texto.includes('Nota del pedido') && texto.includes(visita),texto);
  evento('#confirmarVendedorRif','change',true);
  click('[data-vendedor="registrar"]');
  const modal = $('dialog.confirmar-prepedido');
  assert.match(modal.textContent,/Día de visita\s*Miércoles, Sábado/);
  assert.match(modal.textContent,/Visita programada\s*(Miércoles|Sábado) \d\d\/\d\d\/\d{4}/);
  modal.returnValue = 'si';
  modal.dispatchEvent(new Event('close'));
  await pausa(50);
  assert.ok($('.registro-ok'),$('#estadoEnvioPV')?.textContent);
  assert.ok($('#contenidoCarrito .nota-pedido').textContent.includes(visita));
  texto = '';
  click('[data-pedido="copiar"]');
  click('[data-pedido="imagen"]');
  $('script[src="html2canvas.min.js"]').onload();
  await pausa(15);
  for (const salida of [texto, imagen]) {
    assert.match(salida,/Nota del pedido[\s\S]*Día de visita: Miércoles, Sábado/);
    assert.match(salida,/Visita programada: (Miércoles|Sábado) \d\d\/\d\d\/\d{4}/);
    assert.equal(salida.split('Día de visita').length,2);
  }
});
test('La visita se compone sin modificar la observación ni deducir días de la fecha de venta', () => {
  const ctx = {window:{}};
  runInNewContext(leer('visitas.js'),ctx);
  const {notaPedido} = ctx.window.Visitas;
  const cliente = Object.freeze({nota:'Entregar en portería'});
  const orden = {dia:'2026-12-01',cliente,asignacion:{}};
  assert.equal(notaPedido(orden),'Día de visita: Sin asignar\nEntregar en portería');
  assert.equal(notaPedido({cliente}),cliente.nota);
  assert.equal(notaPedido({}),'');
  orden.asignacion.diaVisita = 'MIE, MIE';
  assert.equal(notaPedido(orden),'Día de visita: Miércoles\nVisita programada: Miércoles 02/12/2026\nEntregar en portería');
});
async function panelPedidosPrueba() {
  const admin = await pagina({admin:true});
  admin.click('[data-tab="pedidos"]');
  const { document, HTMLElement, HTMLSelectElement } = parseHTML(admin.$('#panelPedidos').getAttribute('srcdoc'));
  prepararDOM(HTMLElement,HTMLSelectElement);
  const $ = sel => document.querySelector(sel);
  HTMLElement.prototype.scrollIntoView = () => {};
  const ctx = { document, addEventListener(){}, setTimeout, clearTimeout, console, crypto, URL, TextEncoder };
  ctx.window=ctx;
  for (const f of ['comun.js','visitas.js']) runInNewContext(leer(f),ctx,{filename:f});
  ctx.VJ.esClaveAcceso = async()=>false;
  return { $, ctx };
}
test('El día del pedido usa la fecha de Caracas, incluso sin visita y con un conector anterior', async () => {
  const { $,ctx } = await panelPedidosPrueba();
  const pedidos = Array.from({length:43},(_,i)=>({
    id:String(i),numero:'PV-'+i,numeroFactura:'F-'+i,cliente:{nombre:'Cliente'},situacion:'Vigente',
    dia:i===0?undefined:i===42?'2026-12-29':'2026-12-28',
    registrado_en:i===42?'2026-12-29T16:00:00Z':'2026-12-29T02:05:00Z',
    asignacion:{diaVisita:i===42?'LUNES':''},lineas:[],totales:{final:10}
  }));
  ctx.VJ.conector = async(accion,d)=>{
    if(accion==='pv.sesion')return {rol:'vendedor',nombre:'Asesor'};
    if(accion==='pv.analitica')return {dias:[],asesores:[],totales:{pedidos:43,clientes:1,centavos:43000}};
    assert.equal(accion,'pv.listar');
    return {dias:[],total:pedidos.length,ordenes:pedidos.slice(d.offset,d.offset+40)};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  $('#visitaPV').value='Miércoles';
  await $('#visitaPV').onchange();
  await pausa(15);
  assert.ok($('#tablaPV [data-dia-pedido]'), $('#tablaPV').textContent);
  assert.ok($('#tablaPV [data-sin-visita]'));
  await $('#tablaPV').onclick({target:$('#tablaPV [data-dia-pedido]')});
  assert.equal($('#diaPedidoPV').value,'3');
  assert.equal($('#visitaPV').value,'');
  assert.equal($('#paginaPV').textContent,'0 órdenes');
  await $('#tablaPV').onclick({target:$('#tablaPV [data-todos-dias]')});
  assert.equal($('#paginaPV').textContent,'1–40 de 43');
  $('#visitaPV').value='Miércoles';
  await $('#visitaPV').onchange();
  await $('#tablaPV').onclick({target:$('#tablaPV [data-sin-visita]')});
  assert.equal($('#visitaPV').value,'Sin asignar');
  assert.equal($('#paginaPV').textContent,'1–40 de 42');
  $('#visitaPV').value='Lunes';
  $('#visitaPV').onchange();
  await pausa(15);
  assert.equal($('#paginaPV').textContent,'1–1 de 1');
  assert.match($('#tablaPV').textContent,/F-42/);
  $('#diaPedidoPV').value='1';
  $('#diaPedidoPV').onchange();
  await pausa(15);
  assert.equal($('#visitaPV').value,'');
  assert.equal($('#paginaPV').textContent,'1–40 de 42');
  assert.match($('#tablaPV').textContent,/F-0/);
  assert.doesNotMatch($('#tablaPV').textContent,/F-42/);
  $('#nextPV').onclick();
  await pausa(15);
  assert.equal($('#paginaPV').textContent,'41–42 de 42');
  assert.equal($('#tablaPV tbody').children.length,2);
  assert.match($('#totalesPV').textContent,/2026-12-28/);
  assert.doesNotMatch($('#totalesPV').textContent,/2026-12-29/);
});
test('El conector anterior completa las visitas de órdenes vinculadas solo con un perfil coincidente', async () => {
  const { $,ctx } = await panelPedidosPrueba();
  const asignacion={documento:'J000000111',codigo:'C1',asesor:'Norte',diaVisita:''};
  const base={asignacion,cliente:{nombre:'Cliente'},dia:'2026-12-28',registrado_en:'2026-12-28T15:00:00Z',lineas:[],totales:{final:10}};
  const pedidos=[{...base,numero:'PV-1'}, {...base,numero:'PV-2'}, {...base,numero:'PV-3',asignacion:{...asignacion,asesor:'Sur'}}];
  let llamadas=0;
  ctx.VJ.conector = async(accion,d)=>{
    if(accion==='pv.sesion')return {rol:'vendedor',nombre:'Norte'};
    if(accion==='pv.analitica')return {dias:[],asesores:[],totales:{pedidos:3,clientes:1,centavos:3000}};
    if(accion==='pv.perfil'){
      llamadas++;
      assert.equal(d.codigo,'C1');
      return {perfil:{...asignacion,diaVisita:'MAR / JUE'}};
    }
    return {dias:[],total:d.visita?0:3,ordenes:d.visita?[]:pedidos};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  $('#visitaPV').value='Martes';
  $('#visitaPV').onchange();
  await pausa(30);
  assert.equal(llamadas,2);
  assert.match($('#tablaPV').textContent,/PV-1[\s\S]*PV-2/);
  assert.doesNotMatch($('#tablaPV').textContent,/PV-3/);
  assert.match($('#tablaPV').textContent,/Maestro actual/);
  assert.equal(asignacion.diaVisita,'');
});
test('Panel privado muestra días del maestro, filtra el mes y permite ver el detalle', async () => {
  const { $,ctx } = await panelPedidosPrueba();
  ctx.Date = class extends Date { constructor(...args){ super(...(args.length?args:['2026-12-28T15:00:00Z'])); } };
  const filtros = [];
  let rol = 'vendedor';
  ctx.VJ.esClaveAcceso = async()=>false;
  ctx.VJ.conector = async(accion,d) => {
    if (accion==='pv.sesion') return {rol,nombre:'Asesor'};
    if (accion==='pv.asesores') return {asesores:[]};
    if (accion==='pv.analitica') return {dias:[],asesores:[],totales:{pedidos:1,clientes:1,centavos:250},visitas:[0,1,0,1,0,0,0,0],agenda:{'2026-12-02':1}};
    assert.equal(accion,'pv.listar');
    filtros.push(d);
    return {dias:[],programadaAplicada:d.programada,total:1,ordenes:[{id:'p',numero:'PV-1',cliente:{nombre:'Cliente',nota:'Tocar <timbre>'}, dia:'2026-12-01',
      registrado_en:'2026-12-01T10:00:00Z',asignacion:{diaVisita:'LUN / MIE'},visitaDesdeMaestro:true,lineas:[],totales:{final:2.5}}]};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  assert.equal($('#verGestion').hidden,true);
  assert.equal($('#diasVisitaPV [data-visita="Miércoles"] strong')?.textContent,'1',$('#mensajePV').textContent);
  assert.equal($('#diasVisitaPV [data-visita="Lunes"] strong').textContent,'0');
  await $('#calVisitaPV').onclick();
  const fecha = $('#calendarioPV [data-fecha="2026-12-02"]');
  assert.equal(fecha.querySelector('.monto').textContent,'1');
  await $('#calendarioPV').onclick({target:fecha});
  assert.equal(filtros.at(-1).desde,'2026-12-02');
  assert.equal(filtros.at(-1).hasta,'2026-12-02');
  assert.equal(filtros.at(-1).programada,true);
  assert.equal(filtros.at(-1).visita,'Miércoles');
  await $('#calRegistroPV').onclick();
  await $('#calendarioPV').onclick({target:$('#calendarioPV [data-fecha="2026-12-01"]')});
  assert.equal(filtros.at(-1).programada,false);
  assert.equal(filtros.at(-1).visita,'');
  $('#diasVisitaPV').onclick({target:$('#diasVisitaPV [data-visita="Miércoles"]')});
  await pausa(15);
  assert.equal(filtros.at(-1).visita,'Miércoles');
  assert.match(filtros.at(-1).desde,/-01$/);
  assert.match($('#tablaPV tbody td:nth-child(2)').textContent,/Miércoles.*02\/12\/2026.*Maestro actual/);
  assert.doesNotMatch($('#tablaPV tbody td:nth-child(2)').textContent,/Lunes/);
  await $('#tablaPV').onclick({target:$('[data-detalle]')});
  assert.match($('#detallePV').textContent,/Día de visita.*Miércoles/);
  const nota = $('#detallePV .nota-pedido');
  assert.match(nota.textContent,/Día de visita:.*Lunes.*Miércoles.*Maestro actual[\s\S]*Tocar <timbre>/);
  assert.equal(nota.querySelector('timbre'), null);
  $('#filtrosPV').reset = () => {};
  $('#salirPV').onclick();
  rol = 'admin';
  $('#clavePV').value='solo-prueba-admin';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  await $('#tablaPV').onclick({target:$('[data-detalle]')});
  $('#gestionarPV').onclick();
  assert.match($('#editorPV .nota-pedido').textContent,/Día de visita:.*Lunes.*Miércoles/);
  assert.equal($('#notaPV').value,'Tocar <timbre>');
});

test('Una visita programada por pedido, desde el día de Caracas e incluidos domingos y cambios de año', () => {
  const ctx = {window:{}};
  runInNewContext(leer('visitas.js'),ctx);
  const V = ctx.window.Visitas;
  const cita = (dia, diaVisita) => V.programar(dia, diaVisita)?.fecha;
  assert.equal(cita('2026-12-28','LUNES'),'2026-12-28');
  assert.equal(cita('2026-12-29','Lunes'),'2027-01-04');
  assert.equal(cita('2027-01-03','LUN'),'2027-01-04');
  assert.equal(cita('2027-01-03','DOM / LUN'),'2027-01-03');
  assert.equal(cita('2026-12-28','MARTES'),'2026-12-29');
  assert.equal(cita('2028-02-28','MIÉ / MAR'),'2028-02-29');
  assert.equal(cita('2026-12-28',''),undefined);
  assert.equal(cita('2026-12-28','OTRO'),undefined);
  assert.equal(cita('2026-02-31','Lunes'),undefined);
  assert.equal(cita('','Martes'),undefined);
  assert.equal(V.diaPedido({registrado_en:'2026-12-29T03:59:59Z'}),'2026-12-28');
  assert.equal(V.diaPedido({registrado_en:'2026-12-29T04:00:00Z'}),'2026-12-29');
  for(let i=0;i<7;i++) for(let j=0;j<7;j++){
    const origen = V.desplazar('2026-12-28',i);
    assert.equal(cita(origen,V.dias[j]),V.desplazar('2026-12-28',j+(j<i?7:0)));
  }
});

test('El lunes programado incluye pedidos anteriores, sin duplicar visitas ni mezclar otras semanas', async () => {
  const {$,ctx} = await panelPedidosPrueba();
  ctx.Date = class extends Date { constructor(...args){ super(...(args.length?args:['2027-01-03T15:00:00Z'])); } };
  const pedidos = [['2026-12-28','LUN'],['2026-12-29','LUN'],['2026-12-30','LUN / MIÉ'],
    ['2027-01-03','LUN / MIÉ'],['2027-01-04','LUN'],['2027-01-04','MAR'],['2027-01-04',''],
    ['2027-01-05','LUN']].map(([dia,diaVisita],i)=>({id:String(i),numero:'N-'+i,numeroFactura:'F-'+i,
      dia,registrado_en:dia+'T12:00:00Z',asignacion:{diaVisita},cliente:{nombre:'Cliente'},lineas:[],totales:{final:10}}));
  let remoto;
  ctx.VJ.conector = async(accion,d)=>{
    if(accion==='pv.sesion')return {rol:'vendedor',nombre:'Asesor'};
    if(accion==='pv.analitica')return {dias:[],asesores:[],totales:{pedidos:0,clientes:0,centavos:0},visitas:Array(8).fill(0)};
    assert.equal(accion,'pv.listar');
    remoto = d;
    const ordenes = pedidos.filter(o=>(!d.desde||o.dia>=d.desde)&&(!d.hasta||o.dia<=d.hasta));
    return {dias:[],total:ordenes.length,ordenes};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  $('#desdePV').value=$('#hastaPV').value='2027-01-04';
  $('#visitaPV').value='Lunes';
  await $('#visitaPV').onchange();
  assert.equal(remoto.desde,'2026-12-29');
  assert.equal(remoto.hasta,'2027-01-04');
  assert.equal($('#paginaPV').textContent,'1–3 de 3');
  assert.match($('#tablaPV').textContent,/F-1.*F-3.*F-4/);
  assert.doesNotMatch($('#tablaPV').textContent,/F-[02567]/);
  assert.match($('#totalesPV').textContent,/04\/01\/2027/);
  assert.match($('#tablaPV').textContent,/04\/01\/2027/);
  await $('#tablaPV').onclick({target:$('[data-detalle]')});
  assert.match($('#detallePV .nota-pedido').textContent,/Visita programada: Lunes 04\/01\/2027/);
  $('#desdePV').value='2026-12-28';
  $('#hastaPV').value='2027-01-11';
  await $('#visitaPV').onchange();
  assert.equal($('#totalesPV tbody').children.length,3);
  assert.equal($('#paginaPV').textContent,'1–5 de 5');
  await $('#calVisitaPV').onclick();
  const lunes = $('#calendarioPV [data-fecha="2027-01-04"]');
  assert.equal(lunes.querySelector('.monto').textContent,'3');
  assert.equal($('#diasVisitaPV [data-visita="Lunes"] strong').textContent,'4');
  await $('#calendarioPV').onclick({target:lunes});
  assert.equal($('#paginaPV').textContent,'1–3 de 3');
  assert.equal($('#visitaPV').value,'Lunes');
  $('#visitaPV').value='Programadas';
  $('#hastaPV').value='2027-01-05';
  await $('#visitaPV').onchange();
  assert.equal($('#paginaPV').textContent,'1–4 de 4');
  assert.doesNotMatch($('#tablaPV').textContent,/F-6/);
});

test('El título abre la agenda aun con un conector anterior y cuatro pedidos sin día se pueden consultar', async () => {
  const {$,ctx} = await panelPedidosPrueba();
  ctx.Date = class extends Date { constructor(...args){ super(...(args.length?args:['2026-12-28T15:00:00Z'])); } };
  const pedidos = ['08','09','14','28'].map((dia,i) => ({
    id:'prueba'+i,numero:'Pedido-'+i,dia:'2026-12-'+dia,registrado_en:'2026-12-'+dia+'T12:00:00Z',
    asignacion:{documento:'J00000010'+i,codigo:'C'+i,asesor:'Norte',diaVisita:''},
    cliente:{nombre:'Cliente'},totales:{final:10},lineas:[]
  }));
  let activo = false, falla = false;
  ctx.VJ.conector = async(accion,d)=>{
    if(accion==='pv.sesion')return {rol:'inventario',nombre:'Inventario'};
    if(accion==='pv.asesores')return {asesores:['Norte']};
    if(accion==='pv.analitica')return {dias:[],asesores:[],totales:{pedidos:4,clientes:4,centavos:4000}};
    if(accion==='pv.perfil')return {perfil:{documento:d.documento,asesor:'Norte',diaVisita:activo?'MARTES':''}};
    assert.equal(accion,'pv.listar');
    if(falla)throw new Error('No se pudo leer la hoja');
    const ordenes=pedidos.filter(o=>(!d.desde||o.dia>=d.desde)&&(!d.hasta||o.dia<=d.hasta));
    return {dias:[],total:ordenes.length,ordenes};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  assert.equal($('#titVisitasPV').tagName,'BUTTON');
  assert.equal($('#diasVisitaPV [data-visita="Sin asignar"] strong').textContent,'4');
  await $('#titVisitasPV').onclick();
  assert.equal($('#calVisitaPV').getAttribute('aria-pressed'),'true');
  assert.match($('#estadoAgendaPV').textContent,/4 pedidos sin día de visita/);
  assert.match($('#estadoAgendaPV').textContent,/columna H/);
  assert.equal($('#estadoAgendaPV tbody').children.length,4);
  assert.match($('#estadoAgendaPV').textContent,/Pedido-0[\s\S]*Pedido-3/);
  assert.equal($('#diasVisitaPV [data-visita="Lunes"] strong').textContent,'0');
  await $('#estadoAgendaPV').onclick({target:$('#estadoAgendaPV [data-visita="Sin asignar"]')});
  assert.equal($('#listadoPV').hidden,false);
  assert.equal($('#paginaPV').textContent,'1–4 de 4');
  assert.equal($('#hastaPV').value,'2026-12-31');
  assert.equal($('#desdePV').value,'2026-12-01');
  $('#verAnalitica').onclick();
  falla=true;
  await $('#actualizarAgendaPV').onclick();
  assert.match($('#estadoAgendaPV').textContent,/No se pudo leer la hoja/);
  assert.ok($('#calendarioPV [data-fecha]'));
  falla=false; activo=true;
  await $('#actualizarAgendaPV').onclick();
  assert.equal($('#diasVisitaPV [data-visita="Martes"] strong').textContent,'4');
  assert.equal($('#diasVisitaPV [data-visita="Sin asignar"] strong').textContent,'0');
  assert.equal($('#estadoAgendaPV tbody'),null);
  assert.equal($('#calendarioPV [data-fecha="2026-12-15"] .monto').textContent,'2');
  await $('#calendarioPV').onclick({target:$('#calendarioPV [data-fecha="2026-12-15"]')});
  assert.equal($('#paginaPV').textContent,'1–2 de 2');
  assert.match($('#tablaPV').textContent,/Pedido-1.*Pedido-2/);
});

test('Agenda del servidor muestra solo pendientes vigentes, conserva al asesor y borra la vista al salir', async () => {
  const {$,ctx} = await panelPedidosPrueba();
  ctx.Date = class extends Date { constructor(...args){ super(...(args.length?args:['2026-12-28T15:00:00Z'])); } };
  const registro = {dia:'2026-12-21',registrado_en:'2026-12-21T11:00:00Z',numero:'P-A',numeroFactura:'F-A',
    cliente:{nombre:'Cliente <prueba>'},asignacion:{asesor:'Norte'},totales:{final:1},lineas:[]};
  const filtros=[];
  ctx.VJ.conector = async(accion,d)=>{
    if(accion==='pv.sesion')return {rol:'inventario',nombre:'Inventario'};
    if(accion==='pv.asesores')return {asesores:['Norte']};
    if(accion==='pv.analitica')return {dias:[],asesores:[{asesor:'Norte',centavos:100,pedidos:1,clientes:1}],
      totales:{pedidos:1,clientes:1,centavos:100},visitas:[1,0,0,0,0,0,0,0],agenda:{}};
    assert.equal(accion,'pv.listar');
    filtros.push(d);
    return {dias:[],total:3,ordenes:[registro,{...registro,numero:'P-B',situacion:'Anulada'},{...registro,numero:'P-C',dia:'2026-11-28'}]};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  $('#vendedoresPV').onclick({target:$('#vendedoresPV [data-asesor="Norte"]')});
  await pausa(20);
  await $('#calVisitaPV').onclick();
  assert.equal(filtros.at(-1).visita,'Sin asignar');
  assert.equal(filtros.at(-1).asesor,'Norte');
  assert.equal(filtros.at(-1).desde,'2026-12-01');
  assert.equal(filtros.at(-1).hasta,'2026-12-31');
  assert.equal($('#estadoAgendaPV tbody').children.length,1);
  assert.equal($('#estadoAgendaPV tbody td:nth-child(2)').textContent,'P-A');
  assert.equal($('#estadoAgendaPV tbody td:nth-child(3)').textContent,'F-A');
  assert.equal($('#estadoAgendaPV tbody td:nth-child(4)').textContent,'Cliente <prueba>');
  assert.equal($('#estadoAgendaPV prueba'),null);
  assert.doesNotMatch($('#estadoAgendaPV').textContent,/P-B|P-C/);
  $('#filtrosPV').reset=()=>{};
  $('#salirPV').onclick();
  assert.equal($('#estadoAgendaPV').textContent,'');
  assert.equal($('#diasVisitaPV').textContent,'');
});

test('El resumen anterior separa pendientes del mes, visitas del mes siguiente y pedidos arrastrados',async()=>{
  const {$,ctx} = await panelPedidosPrueba();
  ctx.Date = class extends Date { constructor(...args){ super(...(args.length?args:['2026-12-28T15:00:00Z'])); } };
  const lista=[['2026-11-30','MARTES'],['2026-11-30',''],['2026-12-29','LUNES'],['2026-12-31','']].map(([dia,diaVisita],i)=>({
    dia,registrado_en:dia+'T12:00:00Z',asignacion:{diaVisita},cliente:{nombre:'Prueba'},numero:'N-'+i,totales:{final:5},lineas:[]
  }));
  ctx.VJ.conector = async(accion,d)=>{
    if(accion==='pv.sesion')return {rol:'vendedor',nombre:'Norte'};
    if(accion==='pv.analitica')return {dias:[],asesores:[],totales:{pedidos:2,clientes:2,centavos:1000}};
    assert.equal(accion,'pv.listar');
    return {dias:[],total:4,ordenes:lista};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  await $('#calVisitaPV').onclick();
  assert.equal($('#diasVisitaPV [data-visita="Martes"] strong').textContent,'1');
  assert.equal($('#diasVisitaPV [data-visita="Sin asignar"] strong').textContent,'1');
  assert.match($('#estadoAgendaPV').textContent,/1 pedido pasa al mes siguiente/);
  assert.match($('#estadoAgendaPV tbody').textContent,/N-3/);
  assert.doesNotMatch($('#estadoAgendaPV tbody').textContent,/N-1/);
  await $('#estadoAgendaPV').onclick({target:$('#estadoAgendaPV [data-siguiente]')});
  assert.equal($('#calendarioPV [data-fecha="2027-01-04"] .monto').textContent,'1');
  assert.equal($('#diasVisitaPV [data-visita="Sin asignar"] strong').textContent,'0');
});

test('Al activar el Excel se actualiza la agenda abierta en la misma sesión de Admin',async()=>{
  const app = await importarVisitas([cabVisita, cliente(101,'Martes')]);
  const {$,ctx} = await panelPedidosPrueba();
  ctx.Date = class extends Date { constructor(...args){ super(...(args.length?args:['2026-12-28T15:00:00Z'])); } };
  const marco = app.$('#panelPedidos');
  Object.defineProperty(marco,'contentDocument',{value:ctx.document});
  ctx.frameElement = marco;
  ctx.VJ.conector = async(accion,d)=>{
    if(accion==='pv.sesion')return {rol:'inventario',nombre:'Inventario'};
    if(accion==='pv.asesores')return {asesores:[]};
    if(accion==='pv.analitica')return {dias:[],asesores:[],totales:{pedidos:1,clientes:1,centavos:100}};
    if(accion==='pv.perfil')return {perfil:app.guardados?.[0]};
    const o={dia:'2026-12-28',registrado_en:'2026-12-28T12:00:00Z',numero:'P-A',cliente:{nombre:'Prueba'},
      asignacion:{documento:cliente(101)[1],codigo:'C101',asesor:'Asesor',diaVisita:''},totales:{final:1},lineas:[]};
    return {dias:[],total:1,ordenes:[o]};
  };
  runInNewContext(leer('pedidos-vendedores.js'),ctx);
  $('#clavePV').value='solo-prueba';
  await $('#accesoPV').onsubmit({currentTarget:$('#accesoPV'),preventDefault(){}});
  await $('#titVisitasPV').onclick();
  assert.equal($('#diasVisitaPV [data-visita="Sin asignar"] strong').textContent,'1');
  $('#estadoAgendaPV').onclick({target:$('#estadoAgendaPV [data-maestro]')});
  assert.equal(app.$('#tab-maestro').hidden,false);
  app.click('#pvImportar');
  await pausa(50);
  assert.equal($('#calendarioPV [data-fecha="2026-12-29"] .monto').textContent,'1');
  assert.equal($('#diasVisitaPV [data-visita="Sin asignar"] strong').textContent,'0');
});
