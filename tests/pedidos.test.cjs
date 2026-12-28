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
    deleteRows(i, n) {
      this.filas.splice(i - 1, n);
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
        clearContent: () => {
          for (let i = 0; i < n; i++)
            for (let j = 0; j < k; j++)
              if (this.filas[f - 1 + i]) this.filas[f - 1 + i][c - 1 + j] = '';
        },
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
            },
            findAll: () =>
              this.filas
                .slice(f - 1, f - 1 + n)
                .flatMap((r, i) => (r[c - 1] === t ? [{ getRow: () => f + i }] : []))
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
  const memoria = new Map();
  const cacheDoble = {
    get: (k) => (memoria.has(k) ? memoria.get(k) : null),
    getAll: (ks) => Object.fromEntries(ks.filter((k) => memoria.has(k)).map((k) => [k, memoria.get(k)])),
    put: (k, v) => memoria.set(k, String(v)),
    putAll: (o) => Object.entries(o).forEach(([k, v]) => memoria.set(k, String(v))),
    remove: (k) => memoria.delete(k)
  };
  const ctx = vm.createContext({
    Utilities: util,
    PropertiesService: { getScriptProperties: () => keyStore },
    CacheService: { getScriptCache: () => cacheDoble },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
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
  return { call: (d) => ctx.pvAccion(d), admin, hojas, ctx, memoria, productosPrueba };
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
    const { call, admin, ctx, productosPrueba } = entorno();
    productosPrueba[0].stock = 10000;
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
  test('El perfil se reutiliza cifrado por maestro y por tipo de búsqueda, sin ocultar una reasignación', () => {
    const { call, admin, ctx, memoria } = entorno();
    const importar = asesor => call({ accion: 'pv.maestro', token: admin,
      filas: [{ documento: 'V000001234', codigo: 'SECRETO', nombre: 'Comercial de prueba', zona: 'Norte', asesor }] });
    const buscar = documento => call({ accion: 'pv.perfilRif', documento }).perfil;
    importar('Asesor uno');
    const original = ctx.pvClientePorRif;
    let lecturas = 0;
    ctx.pvClientePorRif = rif => { lecturas++; return original(rif); };
    const perfil = buscar('V000001234');
    assert.deepEqual(buscar('v-00000123-4'), perfil);
    assert.equal(lecturas, 1);
    const entradas = [...memoria].filter(([k]) => k.startsWith('vistaRif1|'));
    assert.equal(entradas.length, 1);
    assert.doesNotMatch(JSON.stringify(entradas), /000001234|SECRETO|Comercial de prueba|Asesor uno/);
    memoria.set(entradas[0][0], 'corrupto');
    assert.deepEqual(buscar('V000001234'), perfil);
    assert.deepEqual(buscar('000001234'), perfil);
    assert.equal(lecturas, 3);
    importar('Asesor dos');
    assert.equal(buscar('000001234').asesor, 'Asesor dos');
    assert.equal(lecturas, 4);
  });

if (require.main === module)
  test('RIF exacto sin código de cliente, confirmación del asesor y reasignación del maestro', () => {
    const { call, admin, ctx } = entorno();
    const c = { documento: 'J-00000001-0', codigo: 'PRIVADO', nombre: 'Cliente de prueba',
      asesor: 'Vendedor Norte', zona: 'Zona privada', sector: { municipio: 'Municipio de prueba', parroquia: 'Parroquia de prueba', ruta: 'R-01' }, diaVisita: 'lunes' };
    const importar = (asesor, otros = []) => call({ accion: 'pv.maestro', token: admin,
      filas: [{ ...c, asesor }, { ...c, documento: 'J0000000101', codigo: '0', nombre: 'Sucursal de prueba' }, ...otros] });
    importar(c.asesor);
    const buscar = documento => call({ accion: 'pv.perfilRif', documento }).perfil;
    const perfil = buscar(' j 00.000.001-0 ');
    assert.deepEqual(buscar('00.000.001-0'), perfil);
    assert.equal(perfil.nombre, c.nombre);
    assert.equal(perfil.asesor, c.asesor);
    assert.deepEqual(Object.keys(perfil).sort(), ['asesor', 'confirmacion', 'diaVisita', 'habilitado', 'nombre', 'sector', 'zona']);
    assert.equal(perfil.zona, c.zona);
    assert.deepEqual({ ...perfil.sector }, c.sector);
    assert.equal(perfil.habilitado, true);
    assert.equal(buscar('J0000000101').habilitado, false);
    assert.equal(buscar('0000000101').habilitado, false);
    assert.throws(() => buscar('V000000010'), /No encontramos/);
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
    const recibo = call({ ...confirmada, documento: '00.000.001-0' }).orden;
    assert.equal(recibo.cliente.documento, 'J000000010');
    assert.equal(recibo.asignacion.diaVisita, 'LUNES');
    assert.deepEqual({ ...recibo.asignacion.sector }, c.sector);
    assert.equal(recibo.cliente.nombre, c.nombre);
    assert.equal(recibo.asignacion.asesor, 'Vendedor Sur');
    assert.ok(!JSON.stringify(recibo).includes('PRIVADO'));
    importar('Vendedor Oeste', [{ ...c, documento: 'V000000010', nombre: 'Otro perfil' }]);
    assert.throws(() => buscar('000000010'), /Agrega la letra/);
    assert.equal(buscar('V000000010').nombre, 'Otro perfil');
    assert.throws(() => call({ ...confirmada, documento: '000000010', pedido: { ...confirmada.pedido, id: crypto.randomUUID() } }), /Agrega la letra/);
    // Un maestro anterior carece del índice numérico. Conserva la distinción entre prefijos.
    ctx.pvMaestroActivo().getRange(1, 7, 1, 1).setValues([['']]);
    assert.throws(() => buscar('000000010'), /Agrega la letra/);
    assert.equal(buscar('0000000101').nombre, 'Sucursal de prueba');
    assert.throws(() => call({ ...confirmada, documento: 'V000000010' }), /otro perfil/);
    assert.equal(call(confirmada).orden.id, recibo.id);
    assert.equal(call({ ...confirmada, documento: '000000010' }).orden.id, recibo.id);
    assert.throws(() => call({ ...confirmada, documento: 'J0000000101' }));
    assert.equal(call({ accion: 'pv.listar', token: admin }).total, 1);
  });

if (require.main === module)
  test('Analítica mensual, caché, aislamiento de vendedor y conteo único de clientes', () => {
    const { call, admin, ctx } = entorno();
    const hoy = new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
    const mes = hoy.slice(0, 7);
    const fin = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();
    const desde = `${mes}-01`, hasta = `${mes}-${String(fin).padStart(2, '0')}`;
    const perfiles = [
      { documento: 'J-10000001-1', codigo: 'C1', nombre: 'Cliente Uno', asesor: 'Asesor A', zona: 'Z1', diaVisita: 'Lunes' },
      { documento: 'J-10000002-2', codigo: 'C2', nombre: 'Cliente Dos', asesor: 'Asesor A', zona: 'Z1', diaVisita: 'Martes' },
      { documento: 'J-10000003-3', codigo: 'C3', nombre: 'Cliente Tres', asesor: 'Asesor B', zona: 'Z2', diaVisita: 'Miércoles' }
    ];
    call({ accion: 'pv.maestro', token: admin, filas: perfiles });
    const vA = call({ accion: 'pv.acceso', token: admin, asesor: 'Asesor A', tope: 0 }).token;
    const vB = call({ accion: 'pv.acceso', token: admin, asesor: 'Asesor B', tope: 0 }).token;
    const o1 = call({ accion: 'pv.registrar', documento: 'J-10000001-1', codigo: 'C1', pedido: { id: crypto.randomUUID(), lineas: [{ id: 1, q: 2 }] } }).orden;
    call({ accion: 'pv.registrar', documento: 'J-10000001-1', codigo: 'C1', pedido: { id: crypto.randomUUID(), lineas: [{ id: 1, q: 1 }] } });
    call({ accion: 'pv.registrar', documento: 'J-10000002-2', codigo: 'C2', pedido: { id: crypto.randomUUID(), lineas: [{ id: 1, q: 3 }] } });
    const o4 = call({ accion: 'pv.registrar', documento: 'J-10000003-3', codigo: 'C3', pedido: { id: crypto.randomUUID(), lineas: [{ id: 1, q: 1 }] } }).orden;
    call({ accion: 'pv.anular', token: admin, id: o4.id, version: 1, motivo: 'Anulación de prueba' });

    const global = call({ accion: 'pv.analitica', token: admin, desde, hasta });
    assert.equal(global.totales.pedidos, 3);
    assert.equal(global.totales.clientes, 2);
    assert.equal(global.totales.anulados, 1);
    assert.equal(global.totales.centavos, 6 * 222);
    assert.equal(global.asesores.length, 2);
    assert.equal(global.asesores[0].asesor, 'Asesor A');
    assert.equal(global.asesores[0].clientes, 2);

    // Un vendedor solo ve su propia analítica aunque envíe otro asesor.
    const soloB = call({ accion: 'pv.analitica', token: vB, desde, hasta, asesor: 'Asesor A' });
    assert.equal(soloB.totales.pedidos, 0);
    assert.equal(soloB.totales.anulados, 1);
    const soloA = call({ accion: 'pv.analitica', token: vA, desde, hasta });
    assert.equal(soloA.totales.pedidos, 3);

    // Al editar una orden se invalida la caché de ese día.
    call({ accion: 'pv.editar', token: admin, id: o1.id, version: 1, motivo: 'Más unidades', lineas: [{ id: 1, q: 4 }] });
    const actualizado = call({ accion: 'pv.analitica', token: admin, desde, hasta });
    assert.equal(actualizado.totales.centavos, 8 * 222);
  });

if (require.main === module)
  test('Escalabilidad para 600 personas haciendo pedidos, reintentos de conector y analítica', async () => {
    const { call, admin, ctx, hojas, productosPrueba } = entorno();
    productosPrueba[0].stock = 10000;
    for (let id = 1000; id < 1750; id++)
      productosPrueba.push({ id, precio: 3.5, stock: 500, producto: 'Item ' + id, marca: 'Prueba' });
    let fetches = 0;
    const origFetchAll = ctx.UrlFetchApp.fetchAll;
    ctx.UrlFetchApp.fetchAll = (urls) => { fetches++; return origFetchAll(urls); };

    const asesores = Array.from({ length: 15 }, (_, i) => `Asesor ${String(i + 1).padStart(2, '0')}`);
    const diasVisita = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
    const maestro = Array.from({ length: 3800 }, (_, i) => ({
      documento: `J${String(100000000 + i)}`,
      codigo: `COD${i + 1}`,
      nombre: `Comercio ${i + 1}`,
      asesor: asesores[i % asesores.length],
      zona: `Zona ${(i % 8) + 1}`,
      diaVisita: diasVisita[i % diasVisita.length]
    }));
    const tMaestro = performance.now();
    const imp = call({ accion: 'pv.maestro', token: admin, filas: maestro });
    const msMaestro = performance.now() - tMaestro;
    assert.equal(imp.total, 3800);

    // 600 clientes distintos hacen un pedido cada uno + prueba de reintento idempotente.
    const tInicio = performance.now();
    const tiempos = [];
    const ids = [];
    for (let i = 0; i < 600; i++) {
      const id = crypto.randomUUID();
      ids.push(id);
      const t0 = performance.now();
      const r = call({
        accion: 'pv.registrar',
        documento: maestro[i].documento,
        codigo: maestro[i].codigo,
        pedido: { id, lineas: [{ id: 1, q: (i % 5) + 1 }] }
      });
      tiempos.push(performance.now() - t0);
      assert.equal(r.orden.numero, `PV-${String(i + 1).padStart(6, '0')}`);
    }
    const ms600 = performance.now() - tInicio;
    tiempos.sort((a, b) => a - b);
    const p95 = tiempos[Math.floor(tiempos.length * 0.95)];

    // La caché del catálogo evita re-descargar JSON en cada pedido (1 sola descarga para 600 pedidos).
    assert.equal(fetches, 1);
    assert.equal(hojas.PV_Ordenes.getLastRow(), 601);

    // Reintento del mismo intento UUID no duplica ni cambia número de orden.
    const dup = call({
      accion: 'pv.registrar',
      documento: maestro[0].documento,
      codigo: maestro[0].codigo,
      pedido: { id: ids[0], lineas: [{ id: 1, q: 1 }] }
    });
    assert.equal(dup.orden.numero, 'PV-000001');
    assert.equal(hojas.PV_Ordenes.getLastRow(), 601);

    // Prueba de concurrencia: 600 personas enviando a la vez con límite de 30 ejecuciones simultáneas y OCUPADO.
    let enVuelo = 0, maxVuelo = 0, rechazados = 0, llamadas = 0;
    const timersCtx = vm.createContext({
      window: { VJ_CONECTOR: { url: 'https://script.google.com/macros/s/test/exec' } },
      crypto: globalThis.crypto,
      AbortController,
      setTimeout,
      clearTimeout,
      fetch: async (_url, opts) => {
        llamadas++;
        const cuerpo = JSON.parse(opts.body);
        if (enVuelo >= 30) {
          rechazados++;
          return { status: 429, json: async () => ({ ok: false, error: 'Service invoked too many times simultaneously' }) };
        }
        enVuelo++;
        if (enVuelo > maxVuelo) maxVuelo = enVuelo;
        await new Promise((r) => setTimeout(r, 2));
        try {
          if (llamadas % 17 === 0) return { status: 200, json: async () => ({ ok: false, error: 'OCUPADO: reintenta' }) };
          const res = call(cuerpo);
          return { status: 200, json: async () => res };
        } finally {
          enVuelo--;
        }
      }
    });
    vm.runInContext(fs.readFileSync(path.join(raiz, 'comun.js'), 'utf8'), timersCtx);
    const lote = Array.from({ length: 600 }, (_, k) =>
      timersCtx.window.VJ.conector('pv.registrar', {
        documento: maestro[600 + k].documento,
        codigo: maestro[600 + k].codigo,
        pedido: { id: crypto.randomUUID(), lineas: [{ id: 1, q: 1 }] }
      }, 60000)
    );
    const resLote = await Promise.all(lote);
    assert.equal(resLote.length, 600);
    assert.ok(rechazados > 0, 'Debe ejercitar el rechazo por concurrencia >30');
    assert.equal(hojas.PV_Ordenes.getLastRow(), 1201);

    // Analítica fría y caliente sobre 1200 órdenes (600 + 600).
    const hoy = new Date(Date.now() - 4 * 3600000).toISOString().slice(0, 10);
    const mes = hoy.slice(0, 7);
    const fin = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate();
    const hastaMes = `${mes}-${String(fin).padStart(2, '0')}`;
    const tCold = performance.now();
    const aCold = call({ accion: 'pv.analitica', token: admin, desde: `${mes}-01`, hasta: hastaMes });
    const msCold = performance.now() - tCold;
    const tWarm = performance.now();
    const aWarm = call({ accion: 'pv.analitica', token: admin, desde: `${mes}-01`, hasta: hastaMes });
    const msWarm = performance.now() - tWarm;
    assert.equal(aCold.totales.pedidos, 1200);
    assert.equal(aCold.totales.clientes, 1200);
    assert.equal(aWarm.totales.pedidos, 1200);
    assert.equal(aCold.asesores.length, 15);

    // Listado optimizado (página 1 de 1200 y búsqueda filtrada).
    const tList = performance.now();
    const l1 = call({ accion: 'pv.listar', token: admin, offset: 0 });
    const msList = performance.now() - tList;
    assert.equal(l1.total, 1200);
    assert.equal(l1.ordenes.length, 40);
    const lFilt = call({ accion: 'pv.listar', token: admin, visita: 'Lunes' });
    assert.ok(lFilt.total > 150);

    console.log(
      `[Escalabilidad] Maestro 3800: ${msMaestro.toFixed(0)}ms | 600 pedidos secuenciales: ${ms600.toFixed(0)}ms (p95=${p95.toFixed(2)}ms) | ` +
      `600 simultáneos en comun.js (maxVuelo=30, reintentos=${rechazados}) ok | Analítica 1200 fría=${msCold.toFixed(1)}ms, caché=${msWarm.toFixed(1)}ms | Listar=${msList.toFixed(1)}ms`
    );
  });

if (require.main === module)
  test('Hoja PV_Stock descontable: descuento al enviar, rollback, devolución, edición y refresco', () => {
    const { call, admin, hojas, ctx, productosPrueba } = entorno();
    productosPrueba[0].stock = 10;
    productosPrueba.push({ id: 2, precio: 5, stock: 4, producto: 'Segundo producto', marca: 'Prueba' });
    const perfil = { documento: 'J-77777777-0', codigo: 'STK1', nombre: 'Cliente Stock', asesor: 'Asesor A', zona: 'Z1' };
    call({ accion: 'pv.maestro', token: admin, filas: [perfil] });

    // Stock inicial sincronizado en PV_Stock y expuesto por pv.stock.
    const st0 = call({ accion: 'pv.stock' }).stock;
    assert.equal(st0[1], 10);
    assert.equal(st0[2], 4);
    assert.ok(hojas.PV_Stock && hojas.PV_Stock.getLastRow() === 4);

    // Primer pedido descuenta 6 de id=1 y 2 de id=2.
    const id1 = crypto.randomUUID();
    const r1 = call({
      accion: 'pv.registrar',
      documento: perfil.documento,
      codigo: perfil.codigo,
      pedido: { id: id1, lineas: [{ id: 1, q: 6 }, { id: 2, q: 2 }] }
    });
    assert.equal(r1.stock[1], 4);
    assert.equal(r1.stock[2], 2);
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 4);

    // Reintento idempotente con el mismo UUID no vuelve a descontar.
    const dup = call({
      accion: 'pv.registrar',
      documento: perfil.documento,
      codigo: perfil.codigo,
      pedido: { id: id1, lineas: [{ id: 1, q: 6 }, { id: 2, q: 2 }] }
    });
    assert.equal(dup.orden.numero, r1.orden.numero);
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 4);

    // Pedido donde línea 1 sí alcanza (2 <= 4) pero línea 2 excede (3 > 2): rechaza atómicamente sin descontar nada.
    assert.throws(
      () => call({
        accion: 'pv.registrar',
        documento: perfil.documento,
        codigo: perfil.codigo,
        pedido: { id: crypto.randomUUID(), lineas: [{ id: 1, q: 2 }, { id: 2, q: 3 }] }
      }),
      /Stock insuficiente/
    );
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 4);
    assert.equal(call({ accion: 'pv.stock' }).stock[2], 2);

    // Editar orden: baja id=1 de 6→3 (devuelve 3, queda 7) y sube id=2 de 2→4 (consume 2, queda 0).
    call({
      accion: 'pv.editar',
      token: admin,
      id: id1,
      version: 1,
      motivo: 'Ajuste de cantidades',
      lineas: [{ id: 1, q: 3 }, { id: 2, q: 4 }]
    });
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 7);
    assert.equal(call({ accion: 'pv.stock' }).stock[2], 0);

    // Anular devuelve todo al stock disponible (7→10, 0→4).
    call({ accion: 'pv.anular', token: admin, id: id1, version: 2, motivo: 'Cliente canceló' });
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 10);
    assert.equal(call({ accion: 'pv.stock' }).stock[2], 4);

    // Nuevo pedido de 3 unidades; cambio de foto/descripción (sin cambiar stock en precios.json) NO borra el descuento.
    const id2 = crypto.randomUUID();
    call({ accion: 'pv.registrar', documento: perfil.documento, codigo: perfil.codigo, pedido: { id: id2, lineas: [{ id: 1, q: 3 }] } });
    productosPrueba[0].producto = 'Producto foto nueva';
    const refNoReset = ctx.pvRefrescarStock('', false);
    assert.equal(refNoReset.sincronizado, false);
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 7);

    // Publicación de nuevo inventario en precios.json (cambia stock 10→25) sí reinicia PV_Stock a 25.
    productosPrueba[0].stock = 25;
    const refReset = ctx.pvRefrescarStock('', false);
    assert.equal(refReset.sincronizado, true);
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 25);

    // Anular orden del ciclo anterior NO infla el nuevo stock de 25.
    call({ accion: 'pv.anular', token: admin, id: id2, version: 1, motivo: 'Cancelación tardía' });
    assert.equal(call({ accion: 'pv.stock' }).stock[1], 25);
  });

if (require.main === module)
  test('Altas por zona con directorio cifrado, selección de asesor y existencias del pedido sin token', () => {
    const { call, admin, ctx, hojas } = entorno();
    const zonas = ['Sur','Sur','Sur','Norte','Norte','Oeste','Sur','Centro','Centro'];
    const asesores = ['A','B','B','A','C','Falta','C','Recuperación','Directo Oficina'];
    const filas = zonas.map((zona,i) => ({ zona, asesor: asesores[i], documento:'J20000000'+i, nombre:'Prueba '+i, codigo:'TEST' }));
    call({ accion:'pv.maestro', token:admin, filas });
    const lista = [{asesor:'A',telefono:'580000000001'},{asesor:'C',telefono:'580000000002'}];
    const activar = (contactos,extra={}) => call({ accion:'pv.contactosWa', token:admin, contactos, ...extra });
    assert.throws(() => activar(lista,{token:''}));
    assert.throws(() => activar([...lista,lista[0]]));
    assert.throws(() => activar([lista[0],{...lista[1],telefono:lista[0].telefono}]));
    activar(lista);
    const ruta = zona => call({ accion:'pv.contactoAlta', zona });
    const sur = ruta('sur').contactos;
    assert.deepEqual(Array.from(sur,c=>c.asesor),['A','B','C']);
    assert.equal(sur[0].telefono,lista[0].telefono);
    assert.equal(sur[1].telefono,'');
    assert.equal(sur[2].telefono,lista[1].telefono);
    assert.deepEqual(Object.keys(sur[0]).sort(),['asesor','telefono']);
    assert.deepEqual(Array.from(ruta('NORTE').contactos,c=>c.asesor),['A','C']);
    assert.deepEqual(Array.from(ruta('Oeste').contactos,c=>[c.asesor,c.telefono]),[['FALTA','']]);
    assert.equal(ruta('Centro').contactos.length,0);
    const directorio=call({accion:'pv.zonasAlta'});
    assert.equal(directorio.zonas.length,4); assert.equal(directorio.asesoresPorZona,true);
    assert.throws(()=>ruta('desconocida'));
    const props = ctx.PropertiesService.getScriptProperties();
    assert.ok(!props.getProperty('PV_CONTACTOS_WA').includes(lista[0].telefono));
    assert.ok(!JSON.stringify(hojas[props.getProperty('PV_MAESTRO')].filas).includes('NORTE'));
    const stock = () => call({accion:'pv.stock'}).stock[1];
    const inicial = stock();
    const perfil = call({accion:'pv.perfilRif',documento:filas[0].documento}).perfil;
    ruta('NORTE'); assert.equal(stock(),inicial);
    const pedido = {accion:'pv.registrarRif',documento:filas[0].documento,confirmacion:perfil.confirmacion,
      vendedorConfirmado:true,pedido:{id:crypto.randomUUID(),lineas:[{id:1,q:1}]}};
    const orden = call(pedido).orden;
    assert.equal(stock(),inicial-1); assert.equal(call(pedido).orden.id,orden.id); assert.equal(stock(),inicial-1);
    call({accion:'pv.maestro',token:admin,filas:[{...filas[0],zona:'Nueva'}]});
    assert.equal(ruta('Nueva').contactos[0].asesor,'A'); assert.throws(()=>ruta('Norte'));
  });

if (require.main === module)
  test('Visitas del maestro en lectura, filtros de varios días, caché y aislamiento por asesor', () => {
    const { call, admin, hojas } = entorno();
    const dia = new Date(Date.now() - 4*3600000).toISOString().slice(0,10);
    const perfil = { documento:'J100000011', codigo:'C1', nombre:'Cliente', zona:'Zona', asesor:'A Norte' };
    const importar = (diaVisita, extra={}) => call({accion:'pv.maestro', token:admin, filas:[{...perfil,diaVisita,...extra}]});
    const alta = () => call({accion:'pv.registrar', documento:perfil.documento, codigo:perfil.codigo,
      pedido:{id:crypto.randomUUID(),lineas:[{id:1,q:1}]}}).orden;
    const listar = (visita,token=admin) => call({accion:'pv.listar',token,visita});
    const mes = (token=admin) => call({accion:'pv.analitica',token,desde:dia,hasta:dia});
    importar('');
    const v = call({accion:'pv.acceso',token:admin,asesor:perfil.asesor,tope:0}).token;
    const otro = call({accion:'pv.acceso',token:admin,asesor:'Otro',tope:0}).token;
    const anterior = alta();
    const ref = JSON.stringify(hojas.PV_Ordenes.filas);
    const semana = new Date(dia+'T00:00:00Z').getUTCDay() || 7;
    const porDia = (diaPedido, token = admin, visita = '') => call({accion:'pv.listar',token,diaPedido,visita});
    assert.equal(porDia(semana).total,1);
    assert.equal(porDia(semana).diaPedidoAplicado,semana);
    assert.equal(porDia(semana % 7 + 1).total,0);
    assert.equal(porDia(semana, otro).total,0);
    assert.equal(porDia(semana, v,'Sin asignar').total,1);
    assert.throws(()=>porDia(8), /día del pedido/);
    assert.equal(mes().visitas[0],1);
    importar('Lun / mié.');
    assert.equal(porDia(semana,v,'Miércoles').total,1);
    assert.equal(porDia(semana,v,'Jueves').total,0);
    assert.equal(mes(v).visitas[3],1);
    assert.equal(mes(otro).visitas[3],0);
    assert.equal(listar('Lunes',otro).total,0);
    assert.equal(listar('Lunes',v).total,1);
    assert.equal(listar('Miércoles').total,1);
    assert.equal(listar('Sin asignar').total,0);
    assert.equal(listar('').ordenes[0].visitaDesdeMaestro,true);
    assert.equal(JSON.stringify(hojas.PV_Ordenes.filas),ref);
    const nueva = alta();
    importar('Jueves');
    assert.equal(listar('Jueves').ordenes[0].id,anterior.id);
    assert.equal(listar('Miércoles').ordenes[0].id,nueva.id);
    assert.equal(mes().totales.pedidos,2);
    assert.deepEqual([...mes().visitas],[0,1,0,1,1,0,0,0]);
    importar('Viernes',{asesor:'Otro'});
    assert.equal(listar('Viernes',v).total,0);
    assert.equal(listar('Sin asignar').total,1);
    importar('Viernes',{codigo:'C2'});
    assert.equal(listar('Viernes').total,0);
    call({accion:'pv.anular',token:admin,id:nueva.id,version:1,motivo:'Prueba'});
    assert.equal(mes().visitas[3],0);
  });

if (require.main === module)
  test('Agenda por fecha de visita respeta el rol, el mes y las anulaciones sin trasladar la venta', () => {
    const { call, admin, hojas } = entorno();
    const dia = new Date(Date.now() - 4*3600000).toISOString().slice(0,10);
    const fecha = n => new Date(Date.parse(dia) + n * 86400000).toISOString().slice(0,10);
    const semana = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
    const nombre = n => semana[new Date(fecha(n)).getUTCDay()];
    const perfil = { documento:'J100000011', codigo:'C1', nombre:'Cliente', zona:'Zona', asesor:'A Norte' };
    const alta = diaVisita => {
      call({accion:'pv.maestro', token:admin, filas:[{...perfil,diaVisita}]});
      return call({accion:'pv.registrar', documento:perfil.documento, codigo:perfil.codigo,
        pedido:{id:crypto.randomUUID(),lineas:[{id:1,q:1}]}}).orden;
    };
    const futuro = alta(nombre(6)), antes = alta(nombre(4)+' / '+nombre(2)), hoy = alta(nombre(0));
    alta('');
    const ref = JSON.stringify(hojas.PV_Ordenes.filas);
    const v = call({accion:'pv.acceso',token:admin,asesor:perfil.asesor,tope:0}).token;
    const otro = call({accion:'pv.acceso',token:admin,asesor:'Otro',tope:0}).token;
    const lista = (n,token=v,extra={}) => call({accion:'pv.listar',programada:true,desde:fecha(n),hasta:fecha(n),token,...extra});
    const mes = (n,token=v) => call({accion:'pv.analitica',desde:fecha(n),hasta:fecha(n),token});
    assert.equal(lista(6).programadaAplicada,true);
    assert.equal(lista(6).ordenes[0].id,futuro.id);
    assert.equal(lista(6).ordenes[0].dia,dia);
    assert.equal(lista(6).dias[0].dia,fecha(6));
    assert.equal(lista(6,otro).total,0);
    assert.equal(lista(6,v,{visita:nombre(0)}).total,0);
    assert.equal(lista(0).ordenes[0].id,hoy.id);
    assert.equal(lista(2,v,{visita:nombre(2)}).ordenes[0].id,antes.id);
    assert.equal(lista(4).total,0);
    assert.equal(lista(0,v,{hasta:fecha(7)}).total,3);
    assert.equal(mes(0).totales.pedidos,4);
    assert.equal(mes(0).agenda[dia],1);
    assert.equal(mes(6).totales.pedidos,0);
    assert.equal(mes(6).agenda[fecha(6)],1);
    assert.equal(mes(6,otro).agenda[fecha(6)],undefined);
    assert.equal(JSON.stringify(hojas.PV_Ordenes.filas),ref);
    call({accion:'pv.anular',token:admin,id:futuro.id,version:1,motivo:'Prueba'});
    assert.equal(mes(6).agenda[fecha(6)],undefined);
    assert.equal(lista(6).dias[0].cantidad,0);
  });
