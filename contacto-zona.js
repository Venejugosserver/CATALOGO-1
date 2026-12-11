/* El cliente escoge su zona. El mensaje de alta contiene únicamente la zona. */
(() => {
  let consultaZonas;
  async function cargarDirectorio() {
    try {
      const r = await VJ.conector('pv.zonasAlta', {}, 8000);
      if (!Array.isArray(r.zonas) || !r.zonas.length) throw new Error('Zonas no disponibles');
      return { zonas: r.zonas, contacto: zona => VJ.conector('pv.contactoAlta', { zona }, 30000) };
    } catch {
      const r = await fetch('rutas-comerciales.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('Directorio no disponible');
      const publicado = await r.json();
      return { zonas: Object.keys(publicado.zonas), periodo: publicado.periodo, contacto(zona) {
        const ruta = publicado.zonas[zona];
        return { alternativa: ruta.alternativa, contactos: ruta.asesores.map(asesor => ({ asesor, telefono: publicado.vendedores[asesor] })) };
      } };
    }
  }
  function zonas() {
    if (!consultaZonas) consultaZonas = cargarDirectorio().catch(e => { consultaZonas = null; throw e; });
    return consultaZonas;
  }
  async function montar(raiz) {
    raiz.innerHTML = '<label class="campo"><span>Zona de tu negocio</span><select disabled><option>Cargando zonas…</option></select></label><div class="resultado-contacto" role="status"></div>';
    const selector = raiz.querySelector('select'), salida = raiz.querySelector('[role="status"]');
    let turno = 0, directorio;
    async function mostrar() {
      const peticion = ++turno, zona = selector.value;
      salida.replaceChildren();
      if (!zona) return;
      salida.textContent = 'Buscando al vendedor de tu zona…';
      try {
        const r = await directorio.contacto(zona);
        if (!raiz.isConnected || peticion !== turno) return;
        const contactos = r.contactos.filter(c => typeof c.asesor === 'string' && /^[1-9]\d{7,14}$/.test(c.telefono));
        salida.textContent = contactos.length ? (r.alternativa ? 'Contacto disponible en tu zona' :
          contactos.length > 1 ? 'Estos vendedores comparten la atención de tu zona. Elige a quién contactar.' : 'Vendedor sugerido para tu zona') :
          'Todavía no hay un WhatsApp registrado para esta zona.';
        for (const c of contactos) {
          const enlace = document.createElement('a');
          enlace.className = 'btn whatsapp-alta'; enlace.target = '_blank'; enlace.rel = 'noopener noreferrer';
          const texto = 'Hola, quisiera registrarme como cliente. Mi negocio está en la zona ' + zona + '.';
          enlace.href = 'https://wa.me/' + c.telefono + '?text=' + encodeURIComponent(texto);
          enlace.textContent = c.asesor + ' · WhatsApp +' + c.telefono;
          salida.append(enlace);
        }
      } catch {
        if (raiz.isConnected && peticion === turno) reintentar('No se pudo consultar el vendedor.', mostrar);
      }
    }
    function reintentar(texto, accion) {
      salida.textContent = texto + ' ';
      const boton = document.createElement('button');
      boton.type = 'button'; boton.className = 'enlace'; boton.textContent = 'Reintentar';
      boton.onclick = accion; salida.append(boton);
    }
    try {
      directorio = await zonas();
      if (!selector.isConnected) return;
      selector.replaceChildren(new Option('Selecciona tu zona', ''));
      for (const z of directorio.zonas) selector.add(new Option(z, z));
      selector.disabled = false; selector.onchange = mostrar;
      if (directorio.periodo) {
        const periodo = document.createElement('small'); periodo.className = 'nota';
        periodo.textContent = 'Directorio de ' + directorio.periodo.toLowerCase(); raiz.append(periodo);
      }
    } catch {
      selector.replaceChildren(new Option('Zonas no disponibles', ''));
      if (raiz.isConnected) reintentar('El directorio de vendedores no está disponible.', () => montar(raiz));
    }
  }
  window.VJContactoZona = { montar };
  const contenedor = document.getElementById('contactoZona');
  if (contenedor) montar(contenedor);
})();
