const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const window = {};
vm.runInNewContext(fs.readFileSync(require.resolve('../comun.js'), 'utf8'), { window });
const v = window.VJ;

test('Unidad comercial, unidad de almacén y excepciones de venta', () => {
  const choco = { marca: 'Nestlé', categoria: 'snacks-dulces', producto: 'Savoy leche' };
  assert.equal(v.unidadDeInventario(choco, 'UNI'), 'BULTO-RISTRA');
  assert.equal(v.unidadDeInventario({ ...choco, sublinea: 'GALLETAS' }, 'DIS'), 'BULTO-RISTRA');
  assert.equal(v.unidadDeInventario({ ...choco, producto: 'Bechamel', sublinea: 'RECIPE SOLUTIONS' }, 'DIS'), 'UNI');
  assert.equal(v.unidadDeInventario({ marca: 'Otra', sublinea: 'GALLETAS' }, 'DIS'), 'UNI');
  assert.equal(v.unidadDeInventario({ marca: 'Nestlé', sublinea: 'NESTUM', producto: 'Nestum chocolate' }, 'CAJA'), 'UNI');
  assert.equal(v.unidadDeInventario({ categoria: 'lacteos-embutidos' }, 'KG'), 'UNI');
  for (const medida of ['DIS', 'UNI', 'CAJA', '']) {
    assert.equal(v.unidadDeInventario({ categoria: 'bebidas' }, medida), medida);
  }
  assert.equal(v.nombreUnidad('BULTO-RISTRA'), 'Bulto-ristra');
});

test('El nombre comercial mantiene la identidad del carrito y ambas búsquedas', () => {
  const original = { id: 21, marca: 'Prueba', producto: 'Referencia de almacén', stock: 5, precio: 3.25 };
  const comercial = v.normalizarProducto({ ...original, producto: 'Queso fresco',
    nombreAlmacen: original.producto, unidad: 'UNI', unidadAlmacen: 'KG' });
  assert.equal(v.firmaProducto(comercial), v.firmaProducto(original));
  assert.match(v.textoIndexable(comercial), /QUESO FRESCO/);
  assert.match(v.textoIndexable(comercial), /REFERENCIA DE ALMACEN/);
  assert.equal(comercial.unidad, 'UNI');
  assert.equal(comercial.unidadAlmacen, 'KG');
  assert.equal(comercial.stock, 5);
  assert.equal(comercial.precio, 3.25);
});
