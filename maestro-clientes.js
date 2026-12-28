/* El archivo original se procesa en memoria. Solo se envían los campos de asignación y visita. */
(() => {
  const $ = (id) => document.getElementById(id);
  const norma = (v) =>
    String(v || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .replace(/\s+/g, ' ')
      .toUpperCase();
  let registros = [],
    lectura = 0;
  const mensaje = (t) => {
    $('pvResultado').textContent = t;
  };
  const colVisita = $('pvColVisita'), formato = $('pvFormatoVisita');
  const COLUMNA_H = 7; // Coordenada literal del Excel, incluso con A o B vacías.
  let origen = [], sinVisita = 0, avisoH = '';
  function habilitarMaestro() {
    $('pvImportar').disabled = !registros.length || $('pvArchivo').disabled ||
      colVisita.value === '' || (sinVisita > 0 && !$('pvSinVisita').checked);
  }
  function revisarVisitas() {
    if (!registros.length) return;
    $('pvSinVisita').checked = false;
    const eleccion = colVisita.value;
    const columna = /^\d+$/.test(eleccion) ? Number(eleccion) : -1;
    const conteo = new Map(Visitas.dias.map(d => [d,0]));
    let invalidos = 0;
    const revisar = [];
    sinVisita = 0;
    registros.forEach((r, i) => {
      const {fila, numero} = origen[i];
      const dias = columna < 0 ? [] : Visitas.leer(fila[columna], formato.value);
      r.diaVisita = dias ? dias.join(', ') : '';
      if (!r.diaVisita) {
        sinVisita++;
        if (!dias) invalidos++;
        if (revisar.length < 8) revisar.push(numero);
      } else {
        for (const dia of dias) conteo.set(dia, conteo.get(dia)+1);
      }
    });
    $('pvVistaVisita').textContent = !eleccion
      ? avisoH + ' Selecciona el origen de las visitas o indica que el archivo no incluye días.'
      : [avisoH, columna >= 0 ? 'Columna ' + XLSX.utils.encode_col(columna) + (columna === COLUMNA_H ? '.' : ' (distinta de H).') : 'Sin columna de visita.',
        registros.length - sinVisita + ' con visita · ' + sinVisita + ' sin asignar.',
        invalidos ? invalidos + ' con formato no reconocido. Revisa el formato o corrige el Excel.' : '',
        revisar.length ? 'Revisa las filas ' + revisar.join(', ') + (sinVisita > revisar.length ? ' y otras.' : '.') : '',
        'Si un cliente tiene varios días, se cuenta en cada uno.'].filter(Boolean).join(' ');
    $('pvDiasMaestro').replaceChildren();
    if (eleccion) for (const [dia,n] of conteo) {
      const b = document.createElement('span');
      b.textContent = dia + ' · ' + n;
      $('pvDiasMaestro').appendChild(b);
    }
    $('pvAvisoVisita').hidden = !eleccion || !sinVisita;
    habilitarMaestro();
  }
  function configurarVisitas(cabeceras) {
    const candidatas = [];
    colVisita.replaceChildren();
    const opcion = (valor, nombre) => {
      const o = document.createElement('option');
      o.value = valor;
      o.textContent = nombre;
      colVisita.appendChild(o);
    };
    const etiquetas = Array.from(cabeceras, (c,i) => {
      if (Visitas.esCabecera(c)) candidatas.push(i);
      return XLSX.utils.encode_col(i) + ' · ' + (String(c || '').trim() || 'Sin encabezado');
    });
    const coincide = norma(cabeceras[COLUMNA_H]) === 'DIA DE VISITA';
    avisoH = coincide ? '' : 'Se esperaba «Día de visita» en la columna H. Verifica la columna antes de activar.';
    const inicial = coincide ? String(COLUMNA_H) : candidatas.length === 1 ? String(candidatas[0]) : '';
    if (!inicial) opcion('', 'Selecciona la columna del Excel');
    etiquetas.forEach((et,i) => opcion(String(i), et));
    opcion('ninguna','Este archivo no incluye días de visita');
    colVisita.value = inicial;
    formato.value = 'texto';
    $('pvVisitas').hidden = false;
    revisarVisitas();
  }
  colVisita.addEventListener('change', revisarVisitas);
  formato.addEventListener('change', revisarVisitas);
  $('pvSinVisita').addEventListener('change', habilitarMaestro);
  function limpiarVisitas() {
    registros = []; origen = [];
    $('pvVisitas').hidden = true;
    $('pvVistaVisita').textContent = '';
    $('pvDiasMaestro').replaceChildren();
    colVisita.replaceChildren();
    $('pvSinVisita').checked = false;
    $('pvImportar').disabled = true;
  }
  $('pvArchivo').addEventListener('change', async (e) => {
    const turno = ++lectura;
    limpiarVisitas();
    mensaje('');
    const archivo = e.target.files[0];
    if (!archivo) return;
    mensaje('Leyendo MAESTRO CLIENTES…');
    try {
      const bytes = await archivo.arrayBuffer();
      const indice = XLSX.read(bytes, { type: 'array', bookSheets: true });
      const nombre = indice.SheetNames.find((n) => norma(n) === 'MAESTRO CLIENTES');
      if (!nombre) throw new Error('Falta la hoja MAESTRO CLIENTES.');
      const libro = XLSX.read(bytes, { type: 'array', sheets: [nombre] });
      const hoja = libro.Sheets[nombre];
      if (!hoja['!ref']) throw new Error('La hoja está vacía.');
      const tabla = XLSX.utils.sheet_to_json(hoja, {
        range: { s: { r: 0, c: 0 }, e: XLSX.utils.decode_range(hoja['!ref']).e },
        header: 1,
        defval: '',
        raw: false,
        blankrows: true
      });
      const columnas = ['RIF', 'CODIGO CLIENTE', 'CLIENTE', 'ZONA', 'ASESOR ACTUAL'];
      const cab = tabla.findIndex((r) => columnas.every((c) => r.some((v) => norma(v) === c)));
      if (cab < 0) throw new Error('Faltan columnas. Se necesitan ' + columnas.join(', ') + '.');
      const cols = columnas.map((c) => tabla[cab].findIndex((v) => norma(v) === c));
      const cabeceras = tabla[cab].map(norma);
      const ubicacion = ['MUNICIPIO', 'PARROQUIA', 'RUTA'].map(c => cabeceras.indexOf(c));
      const fuentes = [];
      const vistos = new Set(),
        filas = [];
      let sinCodigo = 0;
      tabla.slice(cab + 1).forEach((r, i) => {
        const [documento, codigo, nombre, zona, asesor] = cols.map((j) => String(r[j] ?? '').trim());
        if (![documento, codigo, nombre, zona, asesor].some(Boolean)) return;
        const doc = norma(documento).replace(/[.\s-]/g, '');
        if (!/^[A-Z0-9]{5,24}$/.test(doc) || !nombre || !zona || !asesor || vistos.has(doc))
          throw new Error('Documento repetido o perfil incompleto en la fila ' + (cab + i + 2) + '.');
        vistos.add(doc);
        if (!codigo || codigo === '0') sinCodigo++;
        const [municipio, parroquia, ruta] = ubicacion.map(j => String(r[j] ?? '').trim());
        fuentes.push({ fila: r, numero: cab + i + 2 });
        filas.push({ documento: doc, codigo, nombre, zona, asesor, diaVisita: '', sector: { municipio, parroquia, ruta } });
      });
      if (!filas.length) throw new Error('La hoja está vacía.');
      if (turno !== lectura) return;
      registros = filas;
      origen = fuentes;
      configurarVisitas(tabla[cab]);
      mensaje(
        filas.length +
          ' perfiles · ' +
          sinCodigo +
          ' sin código habilitado. La carga reemplazará el maestro activo.'
      );
    } catch (error) {
      if (turno === lectura) { limpiarVisitas(); mensaje(error.message); }
    }
  });
  const token = () => $('pvClaveAdmin').value.trim();
  let contactos = [], compartidos = new Set();
  const contactosActivos = () => contactos.filter(c => !compartidos.has(c.telefono) || $('pvCompartidoWa').checked);
  const mensajeWa = texto => { $('pvResultadoWa').textContent = texto; };
  $('pvArchivoWa').addEventListener('change', async e => {
    const archivo = e.target.files[0];
    contactos = []; compartidos = new Set(); $('pvGuardarWa').disabled = true; $('pvRepetidosWa').hidden = true; $('pvCompartidoWa').checked = false;
    if (!archivo) return;
    try {
      const libro = XLSX.read(await archivo.arrayBuffer(), { type: 'array' });
      const filas = XLSX.utils.sheet_to_json(libro.Sheets[libro.SheetNames[0]], { header: 1, defval: '', raw: false });
      const campos = ['NOMBRE','APELLIDO','NRO DE TELEFONO'];
      const inicio = filas.findIndex(r => campos.every(c => r.map(norma).includes(c)));
      if (inicio < 0) throw new Error('El directorio debe incluir Nombre, Apellido y Nro de Telefono.');
      const [nom, ape, tel] = campos.map(c => filas[inicio].map(norma).indexOf(c));
      const lista = [], vistos = new Set();
      for (const [i, r] of filas.slice(inicio+1).entries()) {
        if (![r[nom],r[ape],r[tel]].some(Boolean)) continue;
        const nombre = norma([r[nom],r[ape]].join(' '));
        const asesor = nombre === 'RICARDO GONZALES' ? 'RICARDO GONZALEZ' : nombre;
        let telefono = String(r[tel] || '').trim().replace(/[\s()+.-]/g, '').replace(/^00/, '');
        if (/^0\d{10}$/.test(telefono)) telefono = '58' + telefono.slice(1);
        if (!asesor || vistos.has(asesor) || !/^[1-9]\d{7,14}$/.test(telefono))
          throw new Error('Revisa el nombre y el teléfono de la fila ' + (inicio+i+2) + '.');
        lista.push({ asesor, telefono }); vistos.add(asesor);
      }
      if (!lista.length) throw new Error('El directorio está vacío.');
      if (e.target.files[0] !== archivo) return;
      contactos = lista;
      const telefonos = new Set();
      for (const c of lista) {
        if (telefonos.has(c.telefono)) compartidos.add(c.telefono);
        telefonos.add(c.telefono);
      }
      $('pvRepetidosWa').hidden = !compartidos.size;
      $('pvGuardarWa').disabled = false;
      const revisar = lista.filter(c => compartidos.has(c.telefono)).map(c => c.asesor);
      mensajeWa(lista.length + ' contactos leídos. ' + (revisar.length ? 'Línea repetida para ' + revisar.join(', ') + '. Se excluye hasta tu confirmación.' : 'La activación sustituye el directorio comercial.'));
    } catch (err) { if (e.target.files[0] === archivo) mensajeWa(err.message); }
  });
  $('pvGuardarWa').onclick = async () => {
    if (!token()) return mensajeWa('Introduce el acceso privado de administración.');
    const lista = contactosActivos();
    if (!lista.length) return mensajeWa('Falta al menos una línea comercial confirmada.');
    if (!confirm('¿Activar estos ' + lista.length + ' WhatsApp comerciales para la atención por zona?')) return;
    $('pvGuardarWa').disabled = true; $('pvArchivoWa').disabled = true;
    try {
      const r = await VJ.conector('pv.contactosWa', { token: token(), contactos: lista, compartidos: $('pvCompartidoWa').checked }, 330000);
      mensajeWa(r.guardados + ' contactos comerciales activos.');
    } catch (err) { mensajeWa(err.message); }
    finally { $('pvGuardarWa').disabled = false; $('pvArchivoWa').disabled = false; }
  };
  $('pvReporteZonas').onclick = () => {
    if (!registros.length) return mensaje('Selecciona el Excel del maestro para descargar su distribución.');
    const grupos = new Map(), asesores = new Map(), zonas = new Map(), dias = new Map();
    const conWhatsapp = new Set(contactosActivos().map(c => c.asesor));
    for (const r of registros) {
      const zona = norma(r.zona), asesor = norma(r.asesor), dia = r.diaVisita || 'Sin asignar';
      const clave = JSON.stringify([zona, asesor]);
      if (!grupos.has(clave)) grupos.set(clave, { zona, asesor, clientes: 0, habilitados: 0 });
      const g = grupos.get(clave);
      g.clientes++;
      if (r.codigo && r.codigo !== '0') g.habilitados++;
      for (const [mapa, valor] of [[asesores,asesor],[zonas,zona],[dias,dia]]) mapa.set(valor,(mapa.get(valor) || 0)+1);
    }
    const wb = XLSX.utils.book_new();
    function hoja(nombre, cab, filas) {
      const ws = XLSX.utils.aoa_to_sheet([cab,...filas]);
      ws['!cols'] = cab.map((s,i) => ({wch: Math.min(64,Math.max(s.length,...filas.map(f => String(f[i]).length))+2)}));
      ws['!autofilter'] = { ref: ws['!ref'] };
      XLSX.utils.book_append_sheet(wb,ws,nombre);
    }
    function resumen(nombre, etiqueta, mapa) {
      const filas = Array.from(mapa).sort((a,b) => b[1]-a[1] || a[0].localeCompare(b[0]));
      hoja(nombre,[etiqueta,'Perfiles','Porcentaje del maestro'],filas.map(([k,n]) => [k,n,+(100*n/registros.length).toFixed(2)]));
    }
    resumen('Asesores','Asesor actual',asesores); resumen('Zonas','Zona',zonas); resumen('Visitas','Día de visita',dias);
    hoja('Zona y asesor',['Zona','Asesor','Perfiles','Habilitados','Porcentaje de su zona','WhatsApp en Excel'],
      Array.from(grupos.values()).sort((a,b) => a.zona.localeCompare(b.zona) || b.clientes-a.clientes).map(g =>
        [g.zona,g.asesor,g.clientes,g.habilitados,+(100*g.clientes/zonas.get(g.zona)).toFixed(2),contactos.length ? (conWhatsapp.has(g.asesor) ? 'Sí' : 'Pendiente') : 'Sin directorio cargado']));
    XLSX.writeFile(wb,'distribucion-clientes.xlsx');
  };
  $('pvImportar').addEventListener('click', async () => {
    if ($('pvImportar').disabled) return;
    if (!registros.length || !token()) {
      mensaje('Introduce el acceso privado de administración.');
      return;
    }
    if (
      !confirm(
        '¿Activar este maestro de ' +
          registros.length +
          ' perfiles, ' + (registros.length - sinVisita) + ' con visita y ' + sinVisita + ' sin día? Las órdenes anteriores conservarán su asignación original.'
      )
    )
      return;
    colVisita.disabled = formato.disabled = $('pvSinVisita').disabled = true;
    $('pvArchivo').disabled = true;
    $('pvImportar').disabled = true;
    try {
      mensaje('Cifrando y activando el maestro…');
      const r = await VJ.conector('pv.maestro', { token: token(), filas: registros }, 330000);
      mensaje('Maestro activo · ' + r.total + ' perfiles, ' + r.sinCodigo + ' sin código habilitado. ' +
        (registros.length - sinVisita) + ' con visita · ' + sinVisita + ' sin asignar.');
      limpiarVisitas();
      $('pvArchivo').value = '';
    } catch (e) {
      mensaje(e.message);
    } finally {
      $('pvArchivo').disabled = false;
      colVisita.disabled = formato.disabled = $('pvSinVisita').disabled = false;
      habilitarMaestro();
    }
  });
  $('pvAlta').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!confirm('¿Emitir un acceso privado? Se reemplazará el anterior de este asesor.')) return;
    const b = e.submitter;
    b.disabled = true;
    $('pvAccesoEmitido').textContent = '';
    try {
      const r = await VJ.conector('pv.acceso', {
        token: token(),
        asesor: $('pvNombreAsesor').value,
        tope: $('pvTope').value
      });
      $('pvAccesoEmitido').textContent = 'Acceso para entregar en privado: ' + r.token;
    } catch (err) {
      $('pvAccesoEmitido').textContent = err.message;
    } finally {
      b.disabled = false;
    }
  });
  $('pvMigrar').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      let inicio = 2,
        total = 0,
        incidencias = [];
      do {
        const r = await VJ.conector('pv.historicos', { token: token(), inicio }, 90000);
        total += r.importados;
        incidencias = incidencias.concat(r.incidencias);
        inicio = r.siguiente;
        mensaje('Recuperadas ' + total + ' órdenes…');
      } while (inicio);
      mensaje(
        total +
          ' órdenes anteriores incorporadas.' +
          (incidencias.length ? ' Revisar filas de la hoja Prepedidos: ' + incidencias.join(', ') : '')
      );
    } catch (err) {
      mensaje(err.message);
    } finally {
      b.disabled = false;
    }
  });
  document.addEventListener('click', (e) => {
    if (e.target.closest('#btnSalir,[data-tab]:not([data-tab="maestro"])')) {
      $('pvClaveAdmin').value = '';
      $('pvAccesoEmitido').textContent = '';
    }
  });
})();
