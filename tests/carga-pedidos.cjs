// node tests/carga-pedidos.cjs [usuarios] [latencia_simulada_ms] [rampa_ms]
// Ensayo local, sin red. Sheets, CacheService y la admisión son simulados.
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { setTimeout: pausa } = require('node:timers/promises');
const { entorno } = require('./pedidos.test.cjs');

const usuarios = Number(process.argv[2] || 3000);
const latencia = Number(process.argv[3] || 20);
const rampa = Number(process.argv[4] || 0);
const limite = 30;
const { call, admin, hojas, productosPrueba } = entorno();
const filas = Array.from({ length: usuarios }, (_, i) => ({
  documento: 'J' + (100000000 + i), codigo: 'CLI' + i, nombre: 'Prueba ' + i,
  asesor: 'Asesor ' + (i % 15), zona: 'Zona ' + (i % 8)
}));
const producto = productosPrueba[0];
producto.stock = usuarios;
for (let id = 1000; id < 1996; id++) {
  productosPrueba.push({ id, producto: 'Producto ' + id, stock: 100, precio: 2 });
}
call({ accion: 'pv.maestro', token: admin, filas });
call({ accion: 'pv.stock' }); // caché caliente antes de la ráfaga

const ocupados = {}, fallos = {}, errores = {};
let activos = 0, pico = 0;
const contexto = {
  window: { VJ_CONECTOR: { url: 'https://prueba.invalid/' } },
  AbortController, setTimeout, clearTimeout,
  fetch: async (_url, opciones) => {
    const datos = JSON.parse(opciones.body);
    if (activos >= limite) {
      ocupados[datos.accion] = (ocupados[datos.accion] || 0) + 1;
      return { status: 429, json: async () => ({ ok: false, error: 'OCUPADO' }) };
    }
    pico = Math.max(pico, ++activos);
    try {
      await pausa(latencia);
      return { status: 200, json: async () => call(datos) };
    } finally { activos--; }
  }
};
vm.runInNewContext(fs.readFileSync(require.resolve('../comun.js'), 'utf8'), contexto);
const { conector } = contexto.window.VJ;
async function sesion({ documento }, i) {
  if (rampa) await pausa(Math.round(rampa * i / usuarios));
  const arranque = performance.now();
  // El catálogo permite continuar con el stock publicado si falla la lectura.
  try { await conector('pv.stock', {}, 12000); }
  catch (e) {
    if (e.message !== 'OCUPADO') throw e;
    fallos.stock = (fallos.stock || 0) + 1;
  }
  let etapa = 'perfil';
  try {
    const { perfil } = await conector('pv.perfilRif', { documento });
    etapa = 'registro';
    const pedido = { id: randomUUID(), lineas: [{ id: producto.id, q: 1 }] };
    const { orden } = await conector('pv.registrarRif', {
      documento, vendedorConfirmado: true, confirmacion: perfil.confirmacion, pedido
    }, 150000);
    assert.equal(orden.id, pedido.id);
    return { numero: orden.numero, ms: performance.now() - arranque };
  } catch (e) {
    fallos[etapa] = (fallos[etapa] || 0) + 1;
    errores[e.message] = (errores[e.message] || 0) + 1;
    if (e.message !== 'OCUPADO') throw e;
  }
}
const inicio = performance.now();
Promise.all(filas.map(sesion)).then(resultados => {
  const ok = resultados.filter(Boolean).sort((a, b) => a.ms - b.ms);
  const p95 = ok[Math.ceil(ok.length * 0.95) - 1];
  const guardadas = hojas.PV_Ordenes ? hojas.PV_Ordenes.getLastRow() - 1 : 0;
  const stockFinal = call({ accion: 'pv.stock' }).stock[producto.id];
  console.log({ usuarios, latencia, rampa, pico, ocupados, fallos, errores, completadas: ok.length,
    guardadas, stockFinal, p95ExitosMs: Math.round(p95?.ms), duracionMs: Math.round(performance.now() - inicio) });
  assert.equal(guardadas, ok.length);
  assert.equal(new Set(ok.map(x => x.numero)).size, ok.length);
  assert.equal(stockFinal, usuarios - ok.length);
  if (Object.keys(fallos).length) process.exitCode = 1;
});
