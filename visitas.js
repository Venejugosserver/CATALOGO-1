/* Formatos de la hoja de clientes y de pedidos anteriores. El código de los
   días numéricos solo se interpreta si el operador elige una convención. */
(() => {
  const dias = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  const norm = s => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();
  const nombres = ['LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO', 'DOMINGO'];
  const alias = ['LU LUN', 'MA MAR', 'MI MIE MIER', 'JU JUE JUEV', 'VI VIE', 'SA SAB', 'DO DOM'];
  const indices = new Map();
  nombres.forEach((v,i) => [v, ...alias[i].split(' ')].forEach(a => indices.set(a,i)));
  function leer(valor, formato = 'texto') {
    const s = norm(valor);
    if (!s || /^(SIN ASIGNAR|SIN VISITA|N\/A|[-—]+)$/.test(s)) return [];
    const partes = s.split(/[\s,.;/|+&-]+/).filter(t => t && t !== 'Y');
    const diasFila = new Set();
    for (const t of partes) {
      let i = indices.get(t);
      if (formato === 'lun1' && /^[1-7]$/.test(t)) i = Number(t)-1;
      if (formato === 'dom1' && /^[1-7]$/.test(t)) i = (Number(t)+5)%7;
      if (formato === 'dom0' && /^[0-6]$/.test(t)) i = (Number(t)+6)%7;
      if (i === undefined) return null;
      diasFila.add(i);
    }
    return [...diasFila].sort((a,b) => a-b).map(i => dias[i]);
  }
  const esCabecera = t => /^(?:DIA(?:S)? (?:DE )?(?:LA )?VISITAS?|VISITAS?(?: (?:DEL? )?(?:ASESOR|VENDEDOR|CLIENTE|COMERCIAL|DIA))?|DIA(?:S)? (?:DE )?(?:RUTA|ATENCION))$/.test(
    norm(t).replace(/[^A-Z0-9]+/g,' ').trim());
  function texto(valor) {
    const lista = leer(valor);
    if (!lista) return 'Revisar · ' + String(valor).trim();
    return lista.join(', ') || 'Sin asignar';
  }
  // La asignación es del maestro. Nunca se guarda dentro del comentario editable.
  function notaPedido(orden) {
    const visita = orden.asignacion ? 'Día de visita: ' + texto(orden.asignacion.diaVisita) : '';
    const comentario = String(orden.cliente?.nota || '').trim();
    return [visita, comentario].filter(Boolean).join('\n');
  }
  window.Visitas = { dias, leer, esCabecera, texto, notaPedido };
})();
