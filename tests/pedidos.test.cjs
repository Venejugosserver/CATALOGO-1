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

if (require.main === module)
  test('Consulta por documento, filtros completos y confirmación del inventario con constancia', () => {
    const { call, admin, ctx } = entorno();
    const inventario = crypto.randomBytes(32).toString('hex');
    ctx.PropertiesService.getScriptProperties().setProperty('PV_INVENTARIO', inventario);
    const perfil = { documento: 'V-00000001-5', codigo: '001', nombre: 'Cliente único',
      asesor: 'Asesor Norte', zona: 'Zona norte', diaVisita: 'Miércoles' };
    call({ accion: 'pv.maestro', token: admin, filas: [perfil] });
    const vendedor = call({ accion: 'pv.acceso', token: admin, asesor: perfil.asesor, tope: 0 }).token;
    const perfilSolicitud = { documento: '00000001', codigo: '001', asesor: perfil.asesor };
    assert.deepEqual(Array.from(call({ accion: 'pv.asesores' }).asesores), [perfil.asesor]);
    assert.equal(call({ ...perfilSolicitud, accion: 'pv.perfil' }).perfil.diaVisita, 'MIERCOLES');
    assert.throws(() => call({ ...perfilSolicitud, accion: 'pv.perfil', codigo: 'ERROR' }));
    assert.throws(() => call({ ...perfilSolicitud, accion: 'pv.perfil', asesor: 'Otro' }));
    const crear = () => ({ ...perfilSolicitud, accion: 'pv.registrar', pedido: {
      id: crypto.randomUUID(), lineas: [{ id: 1, q: 1 }], cliente: { telefono: '123', nota: 'ilegítima' }
    } });
    assert.throws(() => call({ ...crear(), asesor: 'Otro' }));
    const solicitud = crear(), o = call(solicitud).orden;
    assert.equal(call(solicitud).orden.numero, o.numero);
    assert.equal(o.cliente.telefono, undefined);
    assert.equal(o.cliente.nota, undefined);
    for (let i = 0; i < 40; i++) call(crear());
    const listar = (f) => call({ accion: 'pv.listar', token: inventario, ...f });
    const segunda = listar({ offset: 40, buscar: 'cliente unico', visita: 'Miércoles' });
    assert.equal(segunda.ordenes.length, 1);
    assert.equal(segunda.total, 41);
    assert.equal(segunda.dias[0].centavos, 41 * 222);
    assert.equal(listar({ buscar: 'V-000.00001', visita: 'Martes' }).total, 0);
    assert.equal(listar({ buscar: 'V-000.00001' }).total, 41);
    const control = { token: inventario, id: o.id, version: 1, revisado: true, elaborado: false, factura: 'INV-101' };
    const preparar = (d) => call({ ...d, accion: 'pv.prepararControl' });
    const guardar = (d) => call({ ...d, accion: 'pv.guardarControl' });
    assert.throws(() => preparar({ ...control, token: vendedor }));
    assert.throws(() => preparar({ ...control, revisado: false, elaborado: true }));
    assert.throws(() => call({ accion: 'pv.maestro', token: inventario, filas: [perfil] }));
    const constancias = new Set();
    ctx.UrlFetchApp.fetch = (url) => {
      const firma = url.match(/registro-pedidos\/registros\/([a-f0-9]{64})\.txt/)[1];
      return { getResponseCode: () => constancias.has(firma) ? 200 : 404, getContentText: () => firma };
    };
    assert.throws(() => guardar(control), /constancia/);
    assert.equal(listar({ estado: 'confirmado' }).total, 0);
    constancias.add(preparar(control).firma);
    assert.equal(guardar(control).version, 2);
    assert.equal(guardar(control).version, 2);
    assert.throws(() => guardar({ ...control, factura: 'OTRA' }));
    assert.equal(listar({ estado: 'pendiente', buscar: 'inv-101' }).total, 1);
    const final = { ...control, elaborado: true, version: 2 };
    constancias.add(preparar(final).firma);
    assert.equal(guardar(final).version, 3);
    assert.equal(listar({ estado: 'pendiente' }).total, 40);
    assert.equal(listar({ estado: 'confirmado', buscar: 'INV-101' }).dias[0].centavos, 222);
    call({ accion: 'pv.editar', token: admin, id: o.id, version: 3, motivo: 'Cambió el pedido', lineas: [{ id: 1, q: 2 }] });
    assert.equal(listar({ estado: 'confirmado' }).total, 0);
    call({ accion: 'pv.anular', token: admin, id: o.id, version: 4, motivo: 'Cancelación' });
    assert.equal(listar({ estado: 'anulada' }).dias[0].centavos, 0);
  });

if (require.main === module)
  test('El navegador publica una constancia opaca en la rama de inventario y admite un reintento', async () => {
    const firma = 'b'.repeat(64), llamadas = [], contenido = btoa(firma);
    let rama = false, archivo = false;
    const ctx = vm.createContext({ window: {}, btoa, fetch: async (url, op) => {
      assert.ok(url.startsWith('https://api.github.com/repos/Venejugosserver/CATALOGO-1/'));
      assert.equal(op.headers.Authorization, 'Bearer privado-de-prueba');
      llamadas.push(op.method);
      const respuesta = (status, data = {}) => ({ ok: status < 300, status, json: async () => data });
      if (url.endsWith('/git/ref/heads/main')) return respuesta(200, { object: { sha: 'base' } });
      if (url.endsWith('/git/ref/heads/registro-pedidos')) return respuesta(rama ? 200 : 404);
      if (url.endsWith('/git/refs')) {
        assert.deepEqual(JSON.parse(op.body), { ref: 'refs/heads/registro-pedidos', sha: 'base' });
        rama = true; return respuesta(201);
      }
      if (op.method === 'PUT') {
        assert.equal(JSON.parse(op.body).branch, 'registro-pedidos');
        assert.equal(JSON.parse(op.body).content, contenido);
        assert.ok(url.endsWith('/registros/' + firma + '.txt'));
        if (archivo) return respuesta(422);
        archivo = true; return respuesta(201);
      }
      assert.ok(url.endsWith('?ref=registro-pedidos')); return respuesta(200, { content: contenido });
    } });
    vm.runInContext(fs.readFileSync(path.join(raiz, 'inventario-pedidos.js'), 'utf8'), ctx);
    const guardar = ctx.window.PVInventario.guardarConstancia;
    await guardar(firma, 'privado-de-prueba');
    await guardar(firma, 'privado-de-prueba');
    assert.deepEqual(llamadas, ['GET', 'GET', 'POST', 'PUT', 'GET', 'PUT', 'GET']);
  });

if (require.main === module)
  test('RIF exacto sin código de cliente, confirmación del asesor y reasignación del maestro', () => {
    const { call, admin } = entorno();
    const c = { documento: 'J-00000001-0', codigo: 'PRIVADO', nombre: 'Cliente de prueba',
      asesor: 'Vendedor Norte', zona: 'Zona privada', diaVisita: 'lunes' };
    const importar = asesor => call({ accion: 'pv.maestro', token: admin,
      filas: [{ ...c, asesor }, { ...c, documento: 'J0000000101', codigo: '0', nombre: 'Sucursal de prueba' }] });
    importar(c.asesor);
    const buscar = documento => call({ accion: 'pv.perfilRif', documento }).perfil;
    const perfil = buscar(' j 00.000.001-0 ');
    assert.equal(perfil.nombre, c.nombre);
    assert.equal(perfil.asesor, c.asesor);
    assert.deepEqual(Object.keys(perfil).sort(), ['asesor', 'confirmacion', 'habilitado', 'nombre']);
    assert.equal(perfil.habilitado, true);
    assert.equal(buscar('J0000000101').habilitado, false);
    assert.throws(() => buscar('J0000'));
    assert.throws(() => buscar('J000000019'), /No encontramos/);
    const solicitud = { accion: 'pv.registrarRif', documento: c.documento,
      pedido: { id: crypto.randomUUID(), lineas: [{ id: 1, q: 2 }] },
      vendedorConfirmado: true, confirmacion: perfil.confirmacion,
      asesor: 'Un tercero', cliente: { nombre: 'Otro cliente' } };
    assert.throws(() => call({ ...solicitud, vendedorConfirmado: false }), /Confirma/);
    assert.throws(() => call({ ...solicitud, confirmacion: undefined }), /Confirma/);
    assert.throws(() => call({ ...solicitud, documento: 'J0000000101', confirmacion: buscar('J0000000101').confirmacion }), /pendiente/);
    importar('Vendedor Sur');
    assert.throws(() => call(solicitud), /asignación del maestro cambió/);
    const confirmada = { ...solicitud, confirmacion: buscar(c.documento).confirmacion };
    const recibo = call(confirmada).orden;
    assert.equal(recibo.cliente.nombre, c.nombre);
    assert.equal(recibo.asignacion.asesor, 'Vendedor Sur');
    assert.ok(!JSON.stringify(recibo).includes('PRIVADO'));
    importar('Vendedor Oeste');
    assert.equal(call(confirmada).orden.id, recibo.id);
    assert.throws(() => call({ ...confirmada, documento: 'J0000000101' }));
    assert.equal(call({ accion: 'pv.listar', token: admin }).total, 1);
  });
