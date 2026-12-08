// Ejecución local con Node. Los dobles representan Sheets, Properties y el catálogo remoto.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const raiz = path.resolve(__dirname, '..');

function entorno() {
  class Hoja {
    constructor() {
      this.filas = [];
      this.columnas = 26;
      this.max = 1000;
    }
    getLastRow() {
      return this.filas.length;
    }
    getLastColumn() {
      return Math.max(0, ...this.filas.map((r) => r.length));
    }
    getMaxRows() {
      return this.max;
    }
    getMaxColumns() {
      return this.columnas;
    }
    insertRowsAfter(i, n) {
      this.max += n;
    }
    insertColumnsAfter(i, n) {
      this.columnas += n;
    }
    appendRow(r) {
      this.filas.push(Array.from(r));
    }
    getRange(f, c, n = 1, k = 1) {
      const leer = (i, j) => this.filas[f - 1 + i]?.[c - 1 + j] ?? '';
      return {
        getValues: () =>
          Array.from({ length: n }, (_, i) => Array.from({ length: k }, (_, j) => leer(i, j))),
        getValue: () => leer(0, 0),
        setValues: (rs) =>
          rs.forEach((r, i) => {
            this.filas[f - 1 + i] ??= [];
            r.forEach((v, j) => (this.filas[f - 1 + i][c - 1 + j] = v));
          }),
        createTextFinder: (t) => ({
          matchEntireCell: () => ({
            findNext: () => {
              const i = this.filas.slice(f - 1, f - 1 + n).findIndex((r) => r[c - 1] === t);
              return i < 0 ? null : { getRow: () => f + i };
            }
          })
        })
      };
    }
  }
  const hojas = {},
    libro = {
      getSheetByName: (n) => hojas[n],
      insertSheet: (n) => (hojas[n] = new Hoja()),
      deleteSheet: (h) => {
        delete hojas[Object.keys(hojas).find((k) => hojas[k] === h)];
      }
    };
  const admin = crypto.randomBytes(32).toString('hex'),
    p = new Map([
      ['PV_LLAVE', crypto.randomBytes(32).toString('hex')],
      ['PV_ADMIN', admin]
    ]);
  const keyStore = {
    getProperty: (k) => p.get(k),
    setProperty: (k, v) => p.set(k, v),
    deleteProperty: (k) => p.delete(k)
  };
  const util = {
    getUuid: crypto.randomUUID,
    computeHmacSha256Signature: (s, k) => crypto.createHmac('sha256', k).update(s).digest(),
    base64Encode: (b) => Buffer.from(b).toString('base64'),
    base64Decode: (b) => Buffer.from(b, 'base64'),
    newBlob: (x) => ({
      getBytes: () => Buffer.from(x),
      getDataAsString: () => Buffer.from(x).toString('utf8')
    }),
    formatDate: (d) => new Date(d.getTime() - 4 * 3600000).toISOString().slice(0, 10)
  };
  const productosPrueba = [
    { id: 1, precio: 2.22, stock: 30, producto: 'Producto ficticio', marca: 'Prueba' },
    { id: 587, precio: 0, stock: 10 }
  ];
  const ctx = vm.createContext({
    Utilities: util,
    PropertiesService: { getScriptProperties: () => keyStore },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    SpreadsheetApp: { getActiveSpreadsheet: () => libro, flush() {} },
    UrlFetchApp: {
      fetchAll: (urls) =>
        urls.map(({ url }) => ({
          getResponseCode: () => 200,
          getContentText: () => JSON.stringify(url.endsWith('/precios.json') ? productosPrueba : [])
        }))
    }
  });
  for (const f of ['pedidos-servidor/Cifrado.gs', 'pedidos-servidor/Pedidos.gs', 'conector.gs'])
    vm.runInContext(fs.readFileSync(path.join(raiz, f), 'utf8'), ctx, { filename: f });
  return { call: (d) => ctx.pvAccion(d), admin, hojas, ctx };
}
module.exports = { entorno };
if (require.main === module)
  test('Perfiles, cifrado, alcance por asesor, revisiones y recuperación de histórico', () => {
    const { call, admin, hojas, ctx } = entorno();
    const perfil = {
      documento: 'J-00000001-0',
      codigo: 'CTA001',
      nombre: 'Cliente ficticio',
      asesor: 'Asesor Norte',
      zona: 'Zona Norte'
    };
    const token = admin,
      maestro = [perfil, { ...perfil, documento: 'J000000020', codigo: '0' }];
    assert.equal(call({ accion: 'pv.maestro', token, filas: maestro }).sinCodigo, 1);
    assert.throws(() => call({ accion: 'pv.maestro', token, filas: [perfil, perfil] }));
    const crear = (asesor) => call({ accion: 'pv.acceso', token, asesor, tope: 12 }).token;
    const vendedor = crear(perfil.asesor),
      otro = crear('Asesor Sur');
    const id = crypto.randomUUID(),
      solicitud = {
        accion: 'pv.registrar',
        documento: perfil.documento,
        codigo: perfil.codigo,
        pedido: {
          id,
          lineas: [{ id: 1, q: 2, dv: 0 }],
          cliente: { nota: 'Entrega ficticia' },
          asignacion: { asesor: 'Otro' }
        }
      };
    assert.throws(() => call({ ...solicitud, codigo: 'equivocado' }));
    assert.throws(() => call({ ...solicitud, documento: 'J000000020', codigo: '0' }));
    const original = call(solicitud).orden;
    assert.equal(original.asignacion.asesor, perfil.asesor);
    assert.equal(original.totales.final, 4.44);
    assert.equal(call(solicitud).orden.numero, original.numero);
    const conDescuento = {
      ...solicitud,
      pedido: { ...solicitud.pedido, id: crypto.randomUUID(), lineas: [{ id: 1, q: 1, dv: 10 }] }
    };
    assert.throws(() => call({ ...conDescuento, token: otro }));
    assert.equal(call({ ...conDescuento, token: vendedor }).orden.vendedor.nombre, perfil.asesor);
    assert.equal(call({ accion: 'pv.listar', token: vendedor }).total, 2);
    assert.equal(call({ accion: 'pv.listar', token: otro, asesor: perfil.asesor }).total, 0);
    assert.equal(call({ accion: 'pv.listar', token, desde: '2099-01-01' }).total, 0);
    assert.throws(() => call({ accion: 'pv.listar', token: '1234' }));
    assert.throws(() => call({ accion: 'pv.maestro', token: vendedor, filas: maestro }));
    assert.throws(() =>
      call({ ...solicitud, pedido: { id: crypto.randomUUID(), lineas: [{ id: 587, q: 1 }] } })
    );
    const editar = {
      accion: 'pv.editar',
      id,
      version: 1,
      motivo: 'Ajuste solicitado',
      lineas: [{ id: 1, q: 3 }],
      nota: 'Nueva nota'
    };
    assert.throws(() => call({ ...editar, token: vendedor }));
    call({ accion: 'pv.maestro', token, filas: [{ ...perfil, asesor: 'Asesor Sur' }] });
    const mod = call({ ...editar, token }).orden;
    assert.equal(mod.totales.final, 6.66);
    assert.equal(mod.asignacion.asesor, perfil.asesor);
    assert.throws(() => call({ ...editar, token }));
    assert.equal(
      call({ accion: 'pv.anular', token, id, version: 2, motivo: 'Solicitud del cliente' }).orden
        .situacion,
      'Anulada'
    );
    assert.throws(() => call({ ...editar, version: 3, token }));
    assert.equal(call({ accion: 'pv.revisiones', token, id }).eventos.length, 3);
    const legacy = ctx.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Prepedidos');
    const cols = vm.runInContext('HOJAS.Prepedidos', ctx);
    const antigua = {
      id: 'local-previo',
      numero: 'PP-000001',
      recibido_servidor: '2025-01-20T20:00:00Z',
      cliente: 'Histórico ficticio',
      total_usd: 4.44,
      lineas_json: JSON.stringify(original.lineas)
    };
    legacy.appendRow(cols);
    legacy.appendRow(cols.map((k) => antigua[k] ?? ''));
    assert.equal(call({ accion: 'pv.historicos', token }).importados, 1);
    assert.equal(call({ accion: 'pv.historicos', token }).importados, 0);
    const previa = call({ accion: 'pv.listar', token, desde: '2025-01-20', hasta: '2025-01-20' })
      .ordenes[0];
    assert.equal(previa.asignacion, null);
    assert.equal(
      call({ ...editar, token, id: previa.id, documento: perfil.documento, codigo: perfil.codigo })
        .orden.asignacion.asesor,
      'Asesor Sur'
    );
    const stats = ctx.pvEstadisticas('', '', [], [], []);
    assert.equal(stats.prepedidos.length, 2);
    assert.ok(stats.prepedidos.every((p) => p.numero !== original.numero));
    assert.equal(stats.descuentos.length, 1);
    const almacenamiento = JSON.stringify(Object.entries(hojas).filter(([k]) => k !== 'Prepedidos'));
    for (const x of [perfil.nombre, perfil.codigo, 'Entrega ficticia', 'Asesor Sur', 'Nueva nota'])
      assert.ok(!almacenamiento.includes(x));
    const ultima = hojas.PV_Ordenes.filas.at(-1);
    ultima[5] = ultima[5].slice(0, -8) + 'AAAAAAAA';
    assert.throws(() => call({ accion: 'pv.listar', token }));
  });
