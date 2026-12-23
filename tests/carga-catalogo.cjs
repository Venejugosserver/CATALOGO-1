// node tests/carga-catalogo.cjs [usuarios]
// Un cliente HTTP local por visita. Sin URL externa, sin Apps Script ni navegador.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const assert = require('node:assert/strict');
const raiz = path.resolve(__dirname, '..');
const usuarios = Number(process.argv[2] || 3000);
const html = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8');
const rutas = [...new Set([
  'index.html', ...Array.from(html.matchAll(/(?:src|href)="([\w.-]+\.(?:css|js|woff2|png))(?:\?[^"]*)?"/g), m => m[1]),
  'precios.json', 'promociones.json', 'especiales.json', 'vendedores.json', 'tasa.json',
  ...require('../precios.json').filter(p => !p.oculto && p.stock > 0 && p.imagen && p.imagen.startsWith('img/productos/'))
    .sort((a, b) => a.producto.localeCompare(b.producto, 'es')).slice(0, 8).map(p => p.imagen)
])];
const recursos = new Map(rutas.map(ruta => {
  const texto = /\.(css|js|html|json)$/.test(ruta);
  const contenido = fs.readFileSync(path.join(raiz, ruta));
  const cuerpo = texto ? gzipSync(contenido) : contenido;
  return ['/' + ruta, { cuerpo, texto }];
}));
let solicitudes = 0, pico = 0, abiertos = 0;
// Sincronizar la primera respuesta para que las sesiones coincidan de verdad.
const pendientes = [];
let salida;
function liberar() {
  clearTimeout(salida);
  for (const responder of pendientes.splice(0)) responder();
}
const servidor = http.createServer((req, res) => {
  const r = recursos.get(req.url);
  if (!r) return res.writeHead(404).end();
  solicitudes++;
  if (r.texto) res.setHeader('content-encoding', 'gzip');
  res.setHeader('content-length', r.cuerpo.length);
  if (req.url !== '/index.html') return res.end(r.cuerpo);
  pendientes.push(() => res.end(r.cuerpo));
  if (pendientes.length === 1) salida = setTimeout(liberar, 15000);
  if (pendientes.length === usuarios) liberar();
});
servidor.on('connection', socket => {
  pico = Math.max(pico, ++abiertos);
  socket.on('close', () => abiertos--);
});
servidor.keepAliveTimeout = 30000;
function pedir(ruta, agente) {
  return new Promise((ok, falla) => {
    const req = http.get({ host: '127.0.0.1', port: servidor.address().port, path: ruta, agent: agente,
      headers: { 'accept-encoding': 'gzip' } }, res => {
      let bytes = 0;
      res.on('data', datos => { bytes += datos.length; });
      res.on('error', falla);
      res.on('end', () => res.statusCode === 200 && bytes === recursos.get(ruta).cuerpo.length
        ? ok() : falla(new Error('Respuesta inválida para ' + ruta)));
    });
    req.on('error', falla);
    req.setTimeout(30000, () => req.destroy(new Error('Tiempo agotado')));
  });
}
async function visita() {
  const agente = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const inicio = performance.now();
  try {
    for (const ruta of recursos.keys()) await pedir(ruta, agente);
    return performance.now() - inicio;
  } finally { agente.destroy(); }
}
servidor.listen({ host: '127.0.0.1', port: 0, backlog: 4096 }, async () => {
  const inicio = performance.now();
  const resultados = await Promise.allSettled(Array.from({ length: usuarios }, visita));
  servidor.close();
  const duracionMs = Math.round(performance.now() - inicio);
  const correctas = resultados.filter(r => r.status === 'fulfilled').map(r => r.value).sort((a, b) => a - b);
  const p95Ms = Math.round(correctas[Math.ceil(correctas.length * 0.95) - 1]);
  const bytesPorVisita = [...recursos.values()].reduce((s, r) => s + r.cuerpo.length, 0);
  console.log({ usuarios, correctas: correctas.length, solicitudes, pico, archivos: recursos.size,
    bytesPorVisita, p95Ms, duracionMs });
  const error = resultados.find(r => r.status === 'rejected');
  if (error) console.error(error.reason);
  assert.equal(pico, usuarios);
  assert.equal(correctas.length, usuarios);
  assert.equal(solicitudes, usuarios * recursos.size);
});
