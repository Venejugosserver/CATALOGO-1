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
  const caracas = new Intl.DateTimeFormat('en-CA', {
    timeZone:'America/Caracas', year:'numeric', month:'2-digit', day:'2-digit'
  });
  function diaPedido(o) {
    if (o.dia) return o.dia;
    if (!o.registrado_en) return '';
    const instante = new Date(o.registrado_en);
    if (!Number.isFinite(instante.getTime())) return '';
    const partes = Object.fromEntries(caracas.formatToParts(instante).map(p => [p.type, p.value]));
    return [partes.year, partes.month, partes.day].join('-');
  }
  // Solo se hace aritmética sobre el día civil de Caracas, sin moverlo por el huso del navegador.
  function desplazar(iso, dias) {
    const f = new Date(iso + 'T00:00:00Z');
    if (!Number.isFinite(f.getTime()) || f.toISOString().slice(0,10) !== iso) return '';
    f.setUTCDate(f.getUTCDate() + dias);
    return f.toISOString().slice(0,10);
  }
  function programar(iso, valor) {
    const opciones = leer(valor);
    if (!opciones?.length || !desplazar(iso, 0)) return null;
    const inicio = (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7;
    const espera = Math.min(...opciones.map(d => (dias.indexOf(d) - inicio + 7) % 7));
    const fecha = desplazar(iso, espera), dia = dias[(inicio + espera) % 7];
    return {fecha, dia, texto: dia + ' ' + fecha.split('-').reverse().join('/')};
  }
  const cita = o => programar(diaPedido(o), o.asignacion?.diaVisita);
  // La asignación es del maestro. Nunca se guarda dentro del comentario editable.
  function notaPedido(orden) {
    const visita = orden.asignacion ? 'Día de visita: ' + texto(orden.asignacion.diaVisita) : '';
    const comentario = String(orden.cliente?.nota || '').trim();
    const turno = cita(orden);
    return [visita, turno && 'Visita programada: ' + turno.texto, comentario].filter(Boolean).join('\n');
  }
  window.Visitas = { dias, leer, esCabecera, texto, diaPedido, desplazar, programar, cita, notaPedido };
})();
