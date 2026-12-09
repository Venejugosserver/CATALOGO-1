/* Constancia de inventario. El PAT se envía únicamente a api.github.com. */
(() => {
  const base = 'https://api.github.com/repos/Venejugosserver/CATALOGO-1';
  const rama = 'registro-pedidos';
  async function guardarConstancia(firma, token) {
    if (!/^[a-f0-9]{64}$/.test(firma) || !token) throw new Error('Se requiere el token de GitHub de Inventario.');
    const pedir = async (ruta, metodo = 'GET', datos) => {
      const r = await fetch(base + ruta, {
        method: metodo, cache: 'no-store', credentials: 'omit', redirect: 'error',
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: datos ? JSON.stringify(datos) : undefined
      });
      if (r.status === 401 || r.status === 403) throw new Error('Revisa el token de GitHub y su permiso de escritura de contenidos.');
      return r;
    };
    const ref = '/git/ref/heads/' + rama;
    const ramaActual = await pedir(ref);
    if (ramaActual.status === 404) {
      const principal = await pedir('/git/ref/heads/main');
      if (!principal.ok) throw new Error('No se pudo leer la rama principal en GitHub.');
      const sha = (await principal.json()).object.sha;
      const creada = await pedir('/git/refs', 'POST', { ref: 'refs/heads/' + rama, sha });
      if (!creada.ok && !(await pedir(ref)).ok) throw new Error('No se pudo crear la rama de constancias de inventario.');
    } else if (!ramaActual.ok) throw new Error('No se pudo consultar la rama de inventario.');
    const ruta = '/contents/registros/' + firma + '.txt';
    const contenido = btoa(firma);
    const guardado = await pedir(ruta, 'PUT', { message: 'Registrar control de inventario', content: contenido, branch: rama });
    if (!guardado.ok) {
      const previa = await pedir(ruta + '?ref=' + rama);
      if (!previa.ok || (await previa.json()).content.replace(/\s/g, '') !== contenido)
        throw new Error('No se pudo guardar la constancia en GitHub. Reintenta con el mismo pedido.');
    }
  }
  window.PVInventario = { guardarConstancia };
})();
