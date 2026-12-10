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
  $('pvArchivo').addEventListener('change', async (e) => {
    const turno = ++lectura;
    registros = [];
    $('pvImportar').disabled = true;
    const archivo = e.target.files[0];
    if (!archivo) return;
    mensaje('Leyendo MAESTRO CLIENTES…');
    try {
      const bytes = await archivo.arrayBuffer();
      const indice = XLSX.read(bytes, { type: 'array', bookSheets: true });
      const nombre = indice.SheetNames.find((n) => norma(n) === 'MAESTRO CLIENTES');
      if (!nombre) throw new Error('Falta la hoja MAESTRO CLIENTES.');
      const libro = XLSX.read(bytes, { type: 'array', sheets: [nombre] });
      const tabla = XLSX.utils.sheet_to_json(libro.Sheets[nombre], {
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
      const visita = cabeceras.includes('DIA DE VISITA') ? cabeceras.indexOf('DIA DE VISITA') : cabeceras.indexOf('VISITA');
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
        filas.push({ documento: doc, codigo, nombre, zona, asesor, diaVisita: norma(r[visita]) });
      });
      if (!filas.length) throw new Error('La hoja está vacía.');
      if (turno !== lectura) return;
      registros = filas;
      $('pvImportar').disabled = false;
      mensaje(
        filas.length +
          ' perfiles · ' +
          sinCodigo +
          ' sin código habilitado. La carga reemplazará el maestro activo.' +
          (visita < 0 ? ' Falta la columna DIA DE VISITA o VISITA.' : '')
      );
    } catch (error) {
      if (turno === lectura) mensaje(error.message);
    }
  });
  const token = () => $('pvClaveAdmin').value.trim();
  $('pvImportar').addEventListener('click', async () => {
    if (!registros.length || !token()) {
      mensaje('Introduce el acceso privado de administración.');
      return;
    }
    if (
      !confirm(
        '¿Activar este maestro de ' +
          registros.length +
          ' perfiles? Las órdenes anteriores conservarán su asignación.'
      )
    )
      return;
    $('pvArchivo').disabled = true;
    $('pvImportar').disabled = true;
    try {
      mensaje('Cifrando y activando el maestro…');
      const r = await VJ.conector('pv.maestro', { token: token(), filas: registros }, 330000);
      mensaje('Maestro activo · ' + r.total + ' perfiles, ' + r.sinCodigo + ' sin código habilitado.');
      registros = [];
      $('pvArchivo').value = '';
    } catch (e) {
      mensaje(e.message);
    } finally {
      $('pvArchivo').disabled = false;
      $('pvImportar').disabled = !registros.length;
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
