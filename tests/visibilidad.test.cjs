const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { entorno } = require('./pedidos.test.cjs');

test('El servidor conserva el stock y el histórico al ocultar y volver a mostrar', () => {
  const { call, admin, ctx, productosPrueba } = entorno();
  const cliente = { documento: 'J-77777777-0', codigo: 'CLI1', nombre: 'Prueba', asesor: 'Asesor A', zona: 'Z1' };
  call({ accion: 'pv.maestro', token: admin, filas: [cliente] });
  const pedido = q => ({ accion: 'pv.registrar', documento: cliente.documento, codigo: cliente.codigo,
    pedido: { id: randomUUID(), lineas: [{ id: 1, q }] } });
  const solicitud = pedido(4);
  const original = call(solicitud).orden;
  const stock = () => call({ accion: 'pv.stock' }).stock[1];
  assert.equal(stock(), 26);
  productosPrueba[0].oculto = true;
  assert.equal(ctx.pvRefrescarStock('', false).sincronizado, false);
  assert.equal(stock(), 26);
  assert.equal(call(solicitud).orden.numero, original.numero);
  assert.throws(() => call(pedido(1)), /ya no está en el catálogo/);
  const editar = q => call({ accion: 'pv.editar', token: admin, id: original.id,
    version: 1, motivo: 'Revisión', lineas: [{ id: 1, q }] });
  assert.throws(() => editar(5), /ya no está en el catálogo/);
  editar(2);
  assert.equal(stock(), 28);
  delete productosPrueba[0].oculto;
  ctx.pvRefrescarStock('', false);
  assert.equal(call(pedido(1)).stock[1], 27);
});

test('El stock en caché evita lecturas del catálogo y responde a la carga de inventario', () => {
  const { call, memoria, ctx, productosPrueba } = entorno();
  const stock = () => call({ accion: 'pv.stock' }).stock[1];
  assert.equal(stock(), 30);
  memoria.delete('pvCatalogo2#n');
  const descargar = ctx.UrlFetchApp.fetchAll;
  ctx.UrlFetchApp.fetchAll = () => assert.fail('Descarga del catálogo en una consulta de stock ya en caché');
  assert.equal(stock(), 30);
  ctx.UrlFetchApp.fetchAll = descargar;
  productosPrueba[0].stock = 50;
  ctx.pvRefrescarStock('', false);
  assert.equal(stock(), 50);
});
