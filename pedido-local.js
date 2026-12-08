/* Datos privados del pedido en este navegador. La clave AES no es exportable. */
window.PVLocal = (() => {
  let inicio,
    cola = Promise.resolve();
  function transaccion(db, modo, ejecutar) {
    return new Promise((ok, falla) => {
      const tx = db.transaction('datos', modo);
      const solicitud = ejecutar(tx.objectStore('datos'));
      tx.oncomplete = () => ok(solicitud && solicitud.result);
      tx.onabort = tx.onerror = () => falla(tx.error || new Error('Almacenamiento no disponible.'));
    });
  }
  async function abrir() {
    const db = await new Promise((ok, falla) => {
      const abrir = indexedDB.open('vj_pedidos_privados', 1);
      abrir.onupgradeneeded = () => abrir.result.createObjectStore('datos');
      abrir.onsuccess = () => ok(abrir.result);
      abrir.onerror = () => falla(abrir.error);
    });
    let llave = await transaccion(db, 'readonly', (s) => s.get('llave'));
    if (!llave) {
      const nueva = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt'
      ]);
      await transaccion(db, 'readwrite', (s) => {
        const r = s.get('llave');
        r.onsuccess = () => {
          if (!r.result) s.put(nueva, 'llave');
        };
        return r;
      });
      llave = await transaccion(db, 'readonly', (s) => s.get('llave'));
    }
    return { db, llave };
  }
  function base() {
    return inicio || (inicio = abrir());
  }
  async function leer(id) {
    await cola;
    const { db, llave } = await base();
    const r = await transaccion(db, 'readonly', (s) => s.get(id));
    if (!r) return null;
    const bytes = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: r.iv, additionalData: new TextEncoder().encode(id) },
      llave,
      r.datos
    );
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  function guardar(id, obj) {
    const texto = JSON.stringify(obj);
    const actual = cola.then(async () => {
      const { db, llave } = await base();
      if (obj == null) return transaccion(db, 'readwrite', (s) => s.delete(id));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const datos = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id) },
        llave,
        new TextEncoder().encode(texto)
      );
      await transaccion(db, 'readwrite', (s) => s.put({ iv, datos }, id));
    });
    cola = actual.catch(() => {});
    return actual;
  }
  async function borrar() {
    await Promise.all([guardar('carrito', null), guardar('anteriores', null)]);
  }
  return { leer, guardar, borrar };
})();
