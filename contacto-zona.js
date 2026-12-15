/* El cliente escoge su zona. El mensaje de alta contiene únicamente la zona. */
(() => {
  let consultaZonas;
  async function cargarDirectorio() {
    try {
      const r = await VJ.conector('pv.zonasAlta', {}, 8000);
      if (r.asesoresPorZona !== true || !Array.isArray(r.zonas) || !r.zonas.length) throw new Error('Zonas no disponibles');
      return { zonas: r.zonas, contacto: zona => VJ.conector('pv.contactoAlta', { zona }, 30000) };
    } catch {
      const r = await fetch('rutas-comerciales.json?v=asesores-zona', { cache: 'no-cache' });
      if (!r.ok) throw new Error('Directorio no disponible');
      const publicado = await r.json();
      return { zonas: Object.keys(publicado.zonas), periodo: publicado.periodo, contacto(zona) {
        const ruta = publicado.zonas[zona];
        return { contactos: ruta.asesores.map(asesor => ({ asesor, telefono: publicado.vendedores[asesor] || '' })) };
      } };
    }
  }
  function zonas() {
    if (!consultaZonas) consultaZonas = cargarDirectorio().catch(e => { consultaZonas = null; throw e; });
    return consultaZonas;
  }
  let instancia = 0;
  const contactoGeneral = '+58 412-5016394';
  function enlaceWhatsApp(telefono, texto, etiqueta) {
    const enlace = document.createElement('a');
    enlace.className = 'btn whatsapp-alta'; enlace.target = '_blank'; enlace.rel = 'noopener noreferrer';
    enlace.href = 'https://wa.me/' + telefono.replace(/[^0-9]/g, '') + '?text=' + encodeURIComponent(texto);
    enlace.textContent = etiqueta;
    return enlace;
  }
  function ofrecerContactoGeneral(salida) {
    salida.append(enlaceWhatsApp(contactoGeneral, 'Hola, quisiera consultar la cobertura para mi negocio.',
      'WhatsApp de cobertura · ' + contactoGeneral));
  }
  function montar(raiz) {
    const idLista = 'zonas-coincidentes-' + (++instancia);
    raiz.innerHTML = `<label class="campo"><span>Zona de cobertura</span>
      <input type="search" role="combobox" autocomplete="off" spellcheck="false" enterkeyhint="search"
        placeholder="Escribe el nombre de tu zona" aria-autocomplete="list" aria-expanded="false" aria-controls="${idLista}">
      </label>
      <ul class="opciones-zona" id="${idLista}" role="listbox" aria-label="Zonas de cobertura" hidden></ul>
      <div class="estado-zonas" role="status">Cargando zonas…</div>
      <button type="button" class="enlace otra-zona">Mi zona no aparece</button>
      <div class="resultado-contacto" role="status"></div>`;
    const campo = raiz.querySelector('input'), lista = raiz.querySelector('[role="listbox"]');
    const estado = raiz.querySelector('.estado-zonas'), salida = raiz.querySelector('.resultado-contacto');
    let turno = 0, directorio, indice = -1;
    let indiceZonas = [];

    function cerrarLista() {
      lista.hidden = true;
      campo.setAttribute('aria-expanded', 'false');
      campo.removeAttribute('aria-activedescendant');
      indice = -1;
    }
    function filtrar() {
      if (!directorio) return;
      const palabras = VJ.terminosBusqueda(campo.value);
      const coincidencias = indiceZonas.filter(z => palabras.every(palabra => z.nombre.includes(palabra)));
      cerrarLista();
      const opciones = document.createDocumentFragment();
      for (const [i, zona] of coincidencias.entries()) {
        const opcion = document.createElement('li');
        opcion.id = idLista + '-' + i;
        opcion.setAttribute('role', 'option');
        opcion.setAttribute('aria-selected', 'false');
        opcion.textContent = zona.etiqueta;
        opciones.append(opcion);
      }
      lista.replaceChildren(opciones);
      if (!coincidencias.length) {
        estado.textContent = 'No encontramos esa zona.';
        salida.replaceChildren();
        ofrecerContactoGeneral(salida);
        return;
      }
      estado.textContent = '';
      lista.hidden = false;
      lista.scrollTop = 0;
      campo.setAttribute('aria-expanded', 'true');
    }
    function elegir(opcion) {
      campo.value = opcion.textContent;
      cerrarLista();
      estado.textContent = '';
      mostrar(campo.value);
    }
    campo.onfocus = filtrar;
    campo.onclick = () => { if (lista.hidden) filtrar(); };
    campo.oninput = () => {
      if (!directorio) return;
      turno++;
      salida.replaceChildren();
      filtrar();
    };
    const otraZona = raiz.querySelector('.otra-zona');
    campo.onblur = e => { if (e.relatedTarget !== otraZona) cerrarLista(); };
    otraZona.onblur = cerrarLista;
    campo.onkeydown = e => {
      if (e.isComposing) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (lista.hidden) filtrar();
        if (lista.hidden) return;
        e.preventDefault();
        const opciones = lista.children;
        if (indice >= 0) opciones[indice].setAttribute('aria-selected', 'false');
        if (e.key === 'ArrowDown') indice = Math.min(indice + 1, opciones.length - 1);
        else indice = indice < 0 ? opciones.length - 1 : Math.max(0, indice - 1);
        const activa = opciones[indice];
        activa.setAttribute('aria-selected', 'true');
        campo.setAttribute('aria-activedescendant', activa.id);
        activa.scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter' && !lista.hidden) {
        e.preventDefault();
        const opcion = lista.children[indice] || Array.from(lista.children).find(
          item => VJ.normTexto(item.textContent) === VJ.normTexto(campo.value)
        ) || lista.firstElementChild;
        elegir(opcion);
      } else if (e.key === 'Tab') {
        cerrarLista();
      } else if (e.key === 'Escape' && (!lista.hidden || campo.value)) {
        e.stopPropagation();
        if (!lista.hidden) { e.preventDefault(); cerrarLista(); }
      }
    };
    lista.onmousedown = e => e.preventDefault();
    lista.onclick = e => {
      const opcion = e.target.closest('[role="option"]');
      if (opcion) { elegir(opcion); campo.blur(); }
    };
    otraZona.onclick = () => {
      turno++;
      cerrarLista();
      salida.replaceChildren();
      ofrecerContactoGeneral(salida);
    };

    async function mostrar(zona) {
      const peticion = ++turno;
      salida.textContent = 'Buscando al vendedor de tu zona…';
      try {
        const r = await directorio.contacto(zona);
        if (!raiz.isConnected || peticion !== turno) return;
        const contactos = r.contactos;
        salida.replaceChildren();
        if (!contactos.length) {
          salida.textContent = 'El maestro aún no indica un vendedor para esta zona.';
          ofrecerContactoGeneral(salida);
          return;
        }
        const etiqueta = document.createElement('label');
        etiqueta.className = 'campo';
        const titulo = document.createElement('span');
        titulo.textContent = 'Vendedor de la zona';
        const selector = document.createElement('select');
        selector.add(new Option('Selecciona el vendedor', ''));
        for (const c of contactos) selector.add(new Option(c.asesor, c.asesor));
        etiqueta.append(titulo, selector);
        const detalle = document.createElement('div');
        salida.append(etiqueta, detalle);
        function verContacto() {
          detalle.replaceChildren();
          const c = contactos.find(c => c.asesor === selector.value);
          if (!c) return;
          if (!/^[1-9]\d{7,14}$/.test(c.telefono || '')) {
            detalle.textContent = 'El WhatsApp de este vendedor está pendiente. Puedes consultar a cobertura.';
            ofrecerContactoGeneral(detalle);
            return;
          }
          const texto = 'Hola, quisiera registrarme como cliente. Mi negocio está en la zona ' + zona + '.';
          detalle.append(enlaceWhatsApp(c.telefono, texto, c.asesor + ' · WhatsApp +' + c.telefono));
        }
        selector.onchange = verContacto;
        if (contactos.length === 1) { selector.value = contactos[0].asesor; verContacto(); }
      } catch {
        if (raiz.isConnected && peticion === turno) {
          reintentar(salida, 'No se pudo consultar el vendedor.', () => mostrar(zona));
          ofrecerContactoGeneral(salida);
        }
      }
    }
    function reintentar(contenedor, texto, accion) {
      contenedor.textContent = texto + ' ';
      const boton = document.createElement('button');
      boton.type = 'button'; boton.className = 'enlace'; boton.textContent = 'Reintentar';
      boton.onclick = accion; contenedor.append(boton);
    }
    async function cargarZonas() {
      estado.textContent = 'Cargando zonas…';
      salida.replaceChildren();
      try {
        directorio = await zonas();
        if (!campo.isConnected) return;
        indiceZonas = directorio.zonas.map(etiqueta => ({ etiqueta, nombre: VJ.normTexto(etiqueta) }));
        estado.textContent = '';
        if (document.activeElement === campo) filtrar();
        if (directorio.periodo) {
          const periodo = document.createElement('small'); periodo.className = 'nota';
          periodo.textContent = 'Directorio de ' + directorio.periodo.toLowerCase(); raiz.append(periodo);
        }
      } catch {
        if (!campo.isConnected) return;
        reintentar(estado, 'El directorio de vendedores no está disponible.', () => { campo.focus(); cargarZonas(); });
        salida.replaceChildren();
        ofrecerContactoGeneral(salida);
      }
    }
    // No competir con la consulta del RIF de un cliente ya registrado.
    if (raiz.closest('.cobertura-prepedido')) {
      estado.textContent = '';
      campo.addEventListener('focus', cargarZonas, { once: true });
      return;
    }
    return cargarZonas();
  }
  window.VJContactoZona = { montar };
  const contenedor = document.getElementById('contactoZona');
  if (contenedor) montar(contenedor);
})();
