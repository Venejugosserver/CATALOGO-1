/* =========================================================================
   Digimarket · Venejugos — núcleo compartido (catálogo y panel admin)
   Todo lo que toca datos pasa por aquí: normalización, IDs, precios finales,
   categorías y utilidades. Una sola fuente de verdad = cero cruces.
   ========================================================================= */
(function (global) {
  'use strict';

  /* ---------- Configuración de la tienda (edita aquí) ---------- */
  const TIENDA = {
    nombre: 'Digimarket',
    slogan: 'Tu comida en la puerta de tu casa',
    moneda: 'USD',
    avisoDocumento: 'El documento del cliente debe ser el mismo de tu perfil asociado. Si aún no tienes perfil, solicita el alta al vendedor de tu zona.',
    // Número de WhatsApp para recibir pedidos, solo dígitos con código de país
    // (ej. '584141234567'). Déjalo vacío para ocultar el botón.
    whatsapp: '',
    stockBajo: 10,
    archivoProductos: 'precios.json',
    archivoPromociones: 'promociones.json',
    archivoEspeciales: 'especiales.json',
    archivoVendedores: 'vendedores.json',
    archivoTasa: 'tasa.json',
    // Servicios públicos que replican la tasa oficial del BCV (el sitio del BCV
    // no permite leerla desde el navegador). Se prueban en orden.
    fuentesTasa: [
      { nombre: 'DolarApi (oficial BCV)', url: 'https://ve.dolarapi.com/v1/dolares/oficial' },
      { nombre: 'PyDolarVe (BCV)', url: 'https://pydolarve.org/api/v1/dollar?page=bcv&monitor=usd' }
    ],
    tasaVieja: 4, // días tras los cuales la tasa se marca como desactualizada
    // Clave de descuento: desbloquea el descuento
    // en el carrito. Solo se guarda su huella SHA-256 (mayúsculas, sin espacios).
    hashClavePanel: 'ec0545d6dd7c4fde214fcd95a61682baa4899c1c7a4d304dd74a1fbe9d4e0807',
    // Clave para pasar del catálogo al panel administrativo, solo su huella
    hashClaveAcceso: '3fc6b9b6f17b6492fbd70fa8895bcf8a5e7c112b150dda0210276534285c0c5c',
    topeClavePanel: 50, // % máximo por producto cuando se desbloquea con la clave del panel
    carpetaImgProductos: 'img/productos',
    carpetaImgPromos: 'img/promociones'
  };

  /* ---------- Categorías ---------- */
  const CATEGORIAS = [
    { id: 'despensa',          nombre: 'Despensa' },
    { id: 'bebidas',           nombre: 'Bebidas' },
    { id: 'lacteos-embutidos', nombre: 'Lácteos y charcutería' },
    { id: 'snacks-dulces',     nombre: 'Snacks y dulces' },
    { id: 'desayuno-cafe',     nombre: 'Desayuno y café' },
    { id: 'limpieza-hogar',    nombre: 'Hogar y limpieza' },
    { id: 'cuidado-personal',  nombre: 'Cuidado personal' },
    { id: 'bebes',             nombre: 'Bebés' },
    { id: 'otros',             nombre: 'Otros' }
  ];
  const CAT_IDS = new Set(CATEGORIAS.map(c => c.id));
  const nombreCategoria = id => (CATEGORIAS.find(c => c.id === id) || { nombre: 'Otros' }).nombre;

  // Palabras clave por categoría. Gana la palabra que aparece PRIMERO en el
  // nombre del producto (el sustantivo principal), luego la más larga.
  const ORDEN_REGLAS = ['bebes','cuidado-personal','limpieza-hogar','lacteos-embutidos','bebidas','desayuno-cafe','snacks-dulces','despensa'];
  const REGLAS = {"bebes":["GERBER","HUGGIES","PANAL","PANALES","NESTOGENO","CERELAC","COMPOTA","NIDO","NAN"],"cuidado-personal":["CHAMPU","SHAMPOO","ACOND","ACONDICIONADOR","JABON","CREMA DENTAL","DESODORANTE","DEO","KOTEX","ALWAYS","PROTECTOR DIARIO","VASELINE","VASELINA","MASCARILLA","CURAS","PANTENE","HEAD & SHOULDERS","HS SHAMPOO","GEL","AFEITAR","HOJILLAS","RASTRILLO","BALSAMO","CREMA PEINAR","CREMA DE PEINAR","PTN CREMA","TOALLA ALIVE","TOALLA WANITA","TOALLAS HUMEDAS","ALEA TOALLAS","TOALLAS S FRIENDS","FRIENDS PD","SPLASH","VAPORIZE","ORAL B","REXONA","TALCO","COLONIA","BIO CREAM","HORSE POWER"],"limpieza-hogar":["DETERGENTE","LAVAPLATOS","LAVA K SA","CLORO","DESINFECTANTE","SUAVIZANTE","PAPEL HIG","PAPEL HIGIENICO","HIG SEDITA","SERVILLETA","SERVILLETAS","TOALLIN","VELA","VELON","BOMBILLO","ENCENDEDORES","BATERIA","BATERIAS","ENERGIZER","CARBON","BOLIGRAFO","PAPEL DE ALUMINIO","CRYSTAL WRAP","ESPONJA","WASHUP","BRILLANTE","POP 35","CABO MADERA","PALAS RECOGEDOR","RASTRILLO","CREYON","LAPIZ","PEGA LOCA","CIGARRILLOS","PALL MALL","VICEROY","TABACOS","ALPISTE","PEROS","SUPER B","KRIS LAVAPLATOS","NDG","LUCKY STRIKE","BELMONT"],"lacteos-embutidos":["QUESO","LECHE","LECPLV","YOGURT","MANTEQUILLA","JAMON","MORTADELA","SALCHICHA","SALCHIPRADO","CHORIZO","TOCINETA","PECHUGA","MARGARINA","MAVESA","CHULETA","LA CAMPESINA","PARISIENNE","PEPPERONI","SALAMI","CARNATION","CREMA DE LECHE","SVELTY","UPACA LECHE","PIZZA RICA","HUESITO"],"bebidas":["AGUA","AGUAFIEL","REFRESCO","7UP","PEPSI","JUGO","NECTAR","NESTEA","LIPTON","BEBIDA","GLUP","DRINK COLA","MALTA","GOLDEN KOLA","GOLDEN MANZANA","FRUGY","JUSTY","NARANJADA","POWER X","TE DE","TE INFUSION","PARAMO"],"desayuno-cafe":["CAFE","NESCAFE","NESTUM","CEREAL","GRANOLA","AVENA","FLAKES","MERMELADA","CHOCOCAO","KKO","PAN SANDWICH","PAPELON","CAFETIN","AREQUIPE","RICA CHICHA","BEBIDA ACHOC","AIKAS","NESTLE SAVOY BEBIDA"],"snacks-dulces":["CHEETOS","DORITOS","RUFFLES","TOSTITOS","LAYS","GALLETAS","GALLETA","CARAMELOS","CHOCOLATE","GOMITAS","PEPITO","CHICHARRON","MANI","COTUFAS","PONQUECITOS","PANQUE","SAVOY","COCOSETTE","SAMBA","SUSY","TORONTO","MORDISQUITO","RAQUETY","CHUPETA","RIKITI","DELICIAS","CROSTATINA","CARLOTINA","GRISSINIS","PLATANITOS","PLATANO","FLAQUITO","CHOCO LATTE","GALAK","MARILU","BOTECITOS","BOTECITO","DUNGA","CRUST","BIN BIN","VAN ECKEL","DE TODITO","KIT KAT","KITKAT","KK","MARIA SELECTA","MINI MARIA","MENTICAS","MENTITAS","NESTLE OSCURO","NESTSVY","PECAS","STADIUM","FRESINA","PASSION","TAMY","CHEESE TRIS","TORTILLAS","ELITE","KATY","PNGPNG","SODA","GRAGEADO","TODO USO","CHOCOLATES","PUDIN","GELATINA","DIABLITOS","CARAMELO","CHOCOBIN","CRI CRI","RELLENITOS","TORTICAS","NATUCHIPS","BOMBOM"],"despensa":["ACEITE","GRASA VEGETAL","ARROZ","HARINA","PASTA","PASTAS","PASTICHO","RONCO","AZUCAR","SAL","SALSA","SALSAS","MAYONESA","KETCHUP","MOSTAZA","MAGGI","CALDO","ATUN","SDLA ATUN","SARDINA","SARDINAS","CARAOTAS","LENTEJAS","GUISANTES","MAIZ","VINAGRE","MANTECA","LEVADURA","REPOSTERIA","CHAMPINONES","PRIMOR","VATEL","BASE P/COCINAR","CREMA CHANTILLY","CHANTILLY","CREMA P/COCINAR","MELOCOTONES","MEZCLA PARA","DIABLITOS","UW DIABLITOS","PEPITONA","JAMON ENDIABLADO","PREPARADO DE MAYONESA","MONTALBAN AZUCAR","ADOBO","SAZON","PIMIENTA","ONOTO","COMINO","PAN","ARVEJA","MAG","MONTALBAN 0","VEGETALES"]};
  const REGEX_REGLAS = ORDEN_REGLAS.map((cat, pri) => ({
    cat, pri,
    pats: REGLAS[cat].map(k => ({ k, re: new RegExp('(?<![A-Z0-9])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![A-Z0-9])') }))
  }));

  function normTexto(s) {
    return String(s == null ? '' : s)
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .toUpperCase().replace(/[^A-Z0-9&/ ]/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  // Sublínea del sistema de inventario → categoría del catálogo.
  // Las que no estén aquí se clasifican por el nombre del producto.
  const SUBLINEA_CATEGORIA = {"SALSAS Y BASES": "despensa", "PASTAS": "despensa", "ACEITES Y MANTECAS": "despensa", "AZUCAR Y DERIVADOS": "despensa", "CALDOS": "despensa", "ENLATADOS": "despensa", "HARINAS": "despensa", "GRANOS": "despensa", "ATUN": "despensa", "ARROZ": "despensa", "SAZONADORES": "despensa", "SALSAS": "despensa", "SOPAS": "despensa", "CONDIMENTOS Y ESPECIAS": "despensa", "NORMANDA": "despensa", "REPOSTERIA": "despensa", "GELATINA": "despensa", "ALIMENTOS SECOS": "despensa", "LEVADURAS": "despensa", "0 CALORIAS": "despensa", "PAPELON": "despensa", "RECIPE SOLUTIONS": "despensa", "BEBIDAS NO CARBONATADAS": "bebidas", "AGUA": "bebidas", "BEBIDAS CARBONATADAS": "bebidas", "FRUGY": "bebidas", "NESTEA": "bebidas", "AGUA GASIFICADA": "bebidas", "AGUA SABORIZADA": "bebidas", "JUGO": "bebidas", "REFRESCOS": "bebidas", "TE": "bebidas", "RICA CHICHA": "bebidas", "BEBIDAS EN POLVO": "bebidas", "LACTEOS": "lacteos-embutidos", "EMBUTIDOS": "lacteos-embutidos", "QUESOS": "lacteos-embutidos", "CHARCUTERIA": "lacteos-embutidos", "JAMONES": "lacteos-embutidos", "MARGARINA": "lacteos-embutidos", "CREMA DE LECHE": "lacteos-embutidos", "YOGURT": "lacteos-embutidos", "LECHE EVAPORADA": "lacteos-embutidos", "LECHE CONDENSADA": "lacteos-embutidos", "LA CAMPESINA": "lacteos-embutidos", "UPACA": "lacteos-embutidos", "SVELTY": "lacteos-embutidos", "NIDO": "lacteos-embutidos", "MADURADOS": "lacteos-embutidos", "CHOCOLATES": "snacks-dulces", "GALLETAS": "snacks-dulces", "CARAMELOS Y CHUPETAS": "snacks-dulces", "GOMITAS": "snacks-dulces", "BIZCOCHOS": "snacks-dulces", "CARAMELOS": "snacks-dulces", "DORITOS": "snacks-dulces", "CHEETOS": "snacks-dulces", "JACKS": "snacks-dulces", "NATUCHIPS": "snacks-dulces", "RAQUETY": "snacks-dulces", "GALLETAS DULCES": "snacks-dulces", "CHOCOLATES & GALLETAS": "snacks-dulces", "CHEESE TRIS": "snacks-dulces", "PEPITO": "snacks-dulces", "VAN ECKEL": "snacks-dulces", "RUFFLES": "snacks-dulces", "TOSTITOS": "snacks-dulces", "REVOLCON": "snacks-dulces", "SNACKS Y DULCES": "snacks-dulces", "CHOCOLATE": "snacks-dulces", "CONFITERIA": "snacks-dulces", "PIOTELLO": "snacks-dulces", "YUCA SAL": "snacks-dulces", "CAFE": "desayuno-cafe", "NESTUM": "desayuno-cafe", "NESCAFE": "desayuno-cafe", "AVENAS": "desayuno-cafe", "AVENA": "desayuno-cafe", "SUNNY FLAKES": "desayuno-cafe", "CRONCH FLAKES": "desayuno-cafe", "COFFEE MATE": "desayuno-cafe", "PAN": "desayuno-cafe", "CUIDADO DE LA COCINA": "limpieza-hogar", "CIGARRILLOS": "limpieza-hogar", "ALIVE": "limpieza-hogar", "PRODUCTOS DE LIMPIEZA": "limpieza-hogar", "VELAS": "limpieza-hogar", "DESINFECTANTES": "limpieza-hogar", "ESPONJA": "limpieza-hogar", "LUMINART": "limpieza-hogar", "LAVAPLATOS": "limpieza-hogar", "ENCENDEDOR": "limpieza-hogar", "BATERIAS": "limpieza-hogar", "PANASONIC": "limpieza-hogar", "BOLIGRAFO": "limpieza-hogar", "CARBON": "limpieza-hogar", "CLOROS": "limpieza-hogar", "CREYON": "limpieza-hogar", "ENVOLTURAS": "limpieza-hogar", "BIC": "limpieza-hogar", "LAPIZ": "limpieza-hogar", "PEGAS": "limpieza-hogar", "KRIS": "limpieza-hogar", "ENSUENO": "limpieza-hogar", "CUIDADO PERSONAL": "cuidado-personal", "PROTECCION INTIMA": "cuidado-personal", "VENDITAS": "cuidado-personal", "HORSE POWER": "cuidado-personal", "BIO CREAM": "cuidado-personal", "ALIDENT": "cuidado-personal", "JABON DE TOCADOR Y LIQUIDO": "cuidado-personal", "VASELINA": "cuidado-personal", "WANITA": "cuidado-personal", "STEFANY": "cuidado-personal", "COLADOS": "bebes", "CUIDADO INFANTIL": "bebes", "CERELAC": "bebes", "FORMULAS INFANTILES": "bebes", "BABY FLASH": "bebes", "BABY COMBO": "bebes"};
  function categoriaPorSublinea(sublinea, nombre) {
    const c = SUBLINEA_CATEGORIA[normTexto(sublinea)];
    return c || clasificar(nombre);
  }
  const UNIDADES = { UNI: 'Unidad', UND: 'Unidad', UNIDAD: 'Unidad', DIS: 'Display', DISPLAY: 'Display', CAJA: 'Caja', KG: 'Kg', MULTIPACK: 'Multipack', BULTO: 'Bulto', 'BULTO RISTRA': 'Bulto-ristra', PAQ: 'Paquete', PAQUETE: 'Paquete', BOLSA: 'Bolsa', BANDEJA: 'Bandeja', FARDO: 'Fardo' };
  const nombreUnidad = u => UNIDADES[normTexto(u)] || String(u || '').trim();
  // La medida del almacén se conserva independientemente de la unidad que
  // verá el cliente. La conversión es de presentación, sin recalcular el precio.
  function unidadDeInventario(p, almacen) {
    if (p.categoria === 'bebidas') return almacen;
    const marca = normTexto(p.marca), linea = normTexto(p.sublinea);
    if (marca === 'NESTLE' || marca === 'SAVOY') {
      if (/^(CHOCOLATES?|GALLETAS?)( |$)/.test(linea)) return 'BULTO-RISTRA';
      // El inventario histórico incluye referencias sin sublínea.
      const nombre = normTexto(p.nombreAlmacen || p.producto);
      if (!linea && p.categoria === 'snacks-dulces' &&
          /\b(SAVOY|KIT ?KAT|KK 4FINGERS|COCOSETTE|ESPECIALIDADES|OSCURO|PNGPNG|SAMBA|SUSY|TORONTO|GALAK|CRI CRI|RIKIT[IÍ]|CHOCOLATE|GALLETA)\b/.test(nombre))
        return 'BULTO-RISTRA';
    }
    return 'UNI';
  }
  // El código solo es único dentro de cada módulo (el mismo número puede existir en MobilVendor y en Módulo B)
  const claveModuloCodigo = (modulo, codigo) => normTexto(modulo) + '|' + normTexto(codigo).replace(/\s/g, '');

  function clasificar(nombre) {
    const n = ' ' + normTexto(nombre) + ' ';
    let mejor = null;
    for (const g of REGEX_REGLAS) {
      for (const p of g.pats) {
        const m = p.re.exec(n);
        if (m) {
          const key = [m.index, -p.k.length, g.pri];
          if (!mejor || key[0] < mejor.key[0] || (key[0] === mejor.key[0] && (key[1] < mejor.key[1] || (key[1] === mejor.key[1] && key[2] < mejor.key[2])))) {
            mejor = { key, cat: g.cat };
          }
        }
      }
    }
    return mejor ? mejor.cat : 'otros';
  }

  /* ---------- Utilidades ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"'`]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c]));

  // Solo se permiten rutas locales seguras, https, y (en el admin) blob:/data:image
  function urlSegura(u, permitirLocalesTemporales) {
    const s = String(u || '').trim();
    if (!s) return '';
    if (/^https:\/\/[^\s"'<>]+$/i.test(s)) return s;
    if (permitirLocalesTemporales && (/^blob:/i.test(s) || /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(s))) return s;
    if (/^(\.\/)?[\w\-]+(\/[\w\-.]+)*\.(webp|png|jpe?g|gif|avif|svg)$/i.test(s) && !s.includes('..')) return s.replace(/^\.\//, '');
    return '';
  }

  const centavos = n => Math.round((Number(n) || 0) * 100);
  const deCentavos = c => c / 100;
  // Los mismos formatos se usan en cada tarjeta y durante la animación del total.
  const dosDecimales = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  const usd = new Intl.NumberFormat('en-US', dosDecimales);
  const entero = new Intl.NumberFormat('en-US');
  const bs = new Intl.NumberFormat('es-VE', dosDecimales);
  function dinero(n) {
    const v = Number(n) || 0;
    return '$' + usd.format(v);
  }
  function dineroPartes(n) {
    const [ent, dec] = (Number(n) || 0).toFixed(2).split('.');
    return { entero: entero.format(Number(ent)), decimales: dec };
  }

  // Lee números en formato venezolano (2,22 / 1.234,56) o inglés (2.22 / 1,234.56)
  function parseNumero(v) {
    if (typeof v === 'number') return isFinite(v) ? v : NaN;
    let s = String(v == null ? '' : v).trim();
    if (!s) return NaN;
    s = s.replace(/[^\d.,\-]/g, '');
    if (!s || s === '-' ) return NaN;
    const ultPunto = s.lastIndexOf('.'), ultComa = s.lastIndexOf(',');
    if (ultPunto > -1 && ultComa > -1) {
      if (ultComa > ultPunto) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (ultComa > -1) {
      s = (s.match(/,/g).length > 1) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if ((s.match(/\./g) || []).length > 1) {
      s = s.replace(/\./g, '');
    }
    const n = parseFloat(s);
    return isFinite(n) ? n : NaN;
  }
  function parsePorcentaje(v) {
    let n = parseNumero(v);
    if (isNaN(n)) return NaN;
    if (n > 0 && n < 1 && !/%/.test(String(v))) n = n * 100; // celdas con formato % de Excel (0.15)
    return n;
  }
  const limitarDescuento = d => Math.min(90, Math.max(0, Math.round((Number(d) || 0) * 10) / 10));

  // Firma estable de un producto: si el ID se reutiliza para otro artículo,
  // la firma cambia y el carrito lo detecta (evita cruzar productos).
  const firmaProducto = p => normTexto(p.nombreAlmacen || p.producto) + '|' + normTexto(p.marca);
  const claveCodigo = c => normTexto(c).replace(/\s/g, '');

  /* ---------- Normalización de productos ---------- */
  function normalizarProducto(p) {
    const o = p && typeof p === 'object' ? p : {};
    const producto = String(o.producto ?? o.nombre ?? '').replace(/\s+/g, ' ').trim();
    const precio = parseNumero(o.precio);
    const stock = parseNumero(o.stock ?? o.cantidad);
    const categoria = CAT_IDS.has(o.categoria) ? o.categoria : clasificar(producto);
    return {
      id: Number.isInteger(Number(o.id)) && Number(o.id) > 0 ? Number(o.id) : null,
      codigo: String(o.codigo ?? '').trim(),
      producto,
      nombreAlmacen: o.nombreAlmacen && o.nombreAlmacen !== producto ? String(o.nombreAlmacen).trim() : undefined,
      marca: String(o.marca ?? '').replace(/\s+/g, ' ').trim(),
      categoria,
      modulo: String(o.modulo ?? '').trim(),
      unidad: String(o.unidad ?? '').trim().toUpperCase().slice(0, 20),
      unidadAlmacen: o.unidadAlmacen != null && o.unidadAlmacen !== o.unidad
        ? String(o.unidadAlmacen).trim().toUpperCase().slice(0, 20) : undefined,
      unidadManual: o.unidadManual === true || undefined,
      sublinea: String(o.sublinea ?? '').replace(/\s+/g, ' ').trim().slice(0, 60),
      precio: isNaN(precio) || precio < 0 ? 0 : Math.round(precio * 100) / 100,
      descuento: limitarDescuento(o.descuento),
      oculto: o.oculto === true || undefined,
      stock: isNaN(stock) || stock < 0 ? 0 : Math.floor(stock),
      imagen: String(o.imagen ?? '').trim(),
      galeria: Array.isArray(o.galeria) ? o.galeria.map(String).map(s => s.trim()).filter(Boolean).slice(0, 8) : [],
      descripcion: String(o.descripcion ?? '').trim(),
      descripcionAlmacen: String(o.descripcionAlmacen ?? '').trim() || undefined,
      destacado: o.destacado === true || o.destacado === 'true' || o.destacado === 1
    };
  }

  // Normaliza la lista completa y repara IDs faltantes o duplicados.
  function normalizarInventario(lista) {
    const arr = Array.isArray(lista) ? lista : [];
    const usados = new Set();
    const reparados = [];
    const salida = arr.map(normalizarProducto).filter(p => p.producto);
    let max = salida.reduce((m, p) => (p.id && p.id > m ? p.id : m), 0);
    for (const p of salida) {
      if (!p.id || usados.has(p.id)) {
        const viejo = p.id;
        p.id = ++max;
        reparados.push({ producto: p.producto, idAnterior: viejo, idNuevo: p.id });
      }
      usados.add(p.id);
    }
    return { productos: salida, reparados };
  }

  /* ---------- Promociones ---------- */
  function normalizarPromo(p, i) {
    const o = p && typeof p === 'object' ? p : {};
    return {
      id: String(o.id || ('promo-' + (i + 1))).replace(/[^\w\-]/g, '').slice(0, 40) || ('promo-' + (i + 1)),
      titulo: String(o.titulo || '').trim(),
      descripcion: String(o.descripcion || '').trim(),
      etiqueta: String(o.etiqueta || '').trim().slice(0, 24),
      imagen: String(o.imagen || '').trim(),
      imagenMovil: String(o.imagenMovil || '').trim(),
      color: o.color === 'rojo' ? 'rojo' : 'azul',
      desde: /^\d{4}-\d{2}-\d{2}$/.test(o.desde) ? o.desde : '',
      hasta: /^\d{4}-\d{2}-\d{2}$/.test(o.hasta) ? o.hasta : '',
      descuento: limitarDescuento(o.descuento),
      productos: Array.isArray(o.productos) ? [...new Set(o.productos.map(Number).filter(n => Number.isInteger(n) && n > 0))] : [],
      activo: o.activo !== false
    };
  }
  function normalizarPromociones(data) {
    const lista = Array.isArray(data) ? data : (data && Array.isArray(data.promociones) ? data.promociones : []);
    const vistos = new Set();
    return lista.map(normalizarPromo).map(p => {
      let id = p.id, n = 2;
      while (vistos.has(id)) id = p.id + '-' + (n++);
      vistos.add(id); p.id = id; return p;
    });
  }

  const hoyISO = (d = new Date()) => {
    const z = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
  };
  function estadoPromo(p, hoy = hoyISO()) {
    if (!p.activo) return 'inactiva';
    if (p.desde && hoy < p.desde) return 'programada';
    if (p.hasta && hoy > p.hasta) return 'vencida';
    return 'activa';
  }
  const promosActivas = (promos, hoy) => (promos || []).filter(p => estadoPromo(p, hoy) === 'activa');

  // Índice id → mejor promo activa con descuento
  function indicePromos(promos, hoy) {
    const idx = new Map();
    for (const p of promosActivas(promos, hoy)) {
      for (const id of p.productos) {
        const prev = idx.get(id);
        if (!prev || p.descuento > prev.descuento) idx.set(id, p);
      }
    }
    return idx;
  }

  /* ---------- Precio final: ÚNICA función de precios del sistema ----------
     Regla: se aplica el MAYOR descuento entre el del producto y el de las
     promociones activas que lo incluyan. Cálculo en centavos enteros. */
  function precioFinal(p, idxPromos) {
    const promo = idxPromos ? idxPromos.get(p.id) : null;
    const dProd = limitarDescuento(p.descuento);
    const dPromo = promo ? limitarDescuento(promo.descuento) : 0;
    const desc = Math.max(dProd, dPromo);
    const baseC = centavos(p.precio);
    const finalC = Math.round(baseC * (100 - desc) / 100);
    return {
      base: deCentavos(baseC),
      final: deCentavos(finalC),
      finalC,
      descuento: desc,
      ahorro: deCentavos(baseC - finalC),
      fuente: desc === 0 ? null : (dPromo > dProd ? 'promo' : 'producto'),
      promo: dPromo > dProd ? promo : (promo && dPromo === dProd && dPromo > 0 ? promo : null)
    };
  }

  /* ---------- Descuentos especiales del mes ----------
     Un descuento por producto, con su propia descripción y fechas.
     Para el cálculo se tratan como promociones de un solo producto, así siguen
     la misma regla de precios (gana el mayor descuento). */
  function normalizarEspeciales(data) {
    const lista = Array.isArray(data) ? data : [];
    const vistos = new Set();
    return lista.map((o, i) => {
      o = o && typeof o === 'object' ? o : {};
      let id = String(o.id || ('esp-' + (i + 1))).replace(/[^\w\-]/g, '').slice(0, 40) || ('esp-' + (i + 1));
      let n = 2; const base = id; while (vistos.has(id)) id = base + '-' + (n++); vistos.add(id);
      return {
        id,
        producto: Number.isInteger(Number(o.producto)) && Number(o.producto) > 0 ? Number(o.producto) : 0,
        descuento: limitarDescuento(o.descuento),
        descripcion: String(o.descripcion || '').replace(/\s+/g, ' ').trim().slice(0, 180),
        desde: /^\d{4}-\d{2}-\d{2}$/.test(o.desde) ? o.desde : '',
        hasta: /^\d{4}-\d{2}-\d{2}$/.test(o.hasta) ? o.hasta : '',
        activo: o.activo !== false
      };
    }).filter(e => e.producto);
  }
  const especialesComoPromos = (lista) => (lista || []).map(e => ({
    id: 'esp:' + e.id, especial: true, titulo: 'Descuento especial', descripcion: e.descripcion, etiqueta: '',
    imagen: '', imagenMovil: '', color: 'rojo', desde: e.desde, hasta: e.hasta, descuento: e.descuento,
    productos: [e.producto], activo: e.activo
  }));

  /* ---------- Vendedores: clave cifrada con PBKDF2 ----------
     vendedores.json es público: solo guarda nombre, tope, sal y huella. */
  const ITER_VENDEDOR = 150000;
  const aHex = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
  const deHex = (h) => new Uint8Array((String(h).match(/.{2}/g) || []).map(x => parseInt(x, 16)));
  function normalizarVendedores(data) {
    const lista = Array.isArray(data) ? data : [];
    const vistos = new Set();
    return lista.map((o, i) => {
      o = o && typeof o === 'object' ? o : {};
      let id = String(o.id || ('ven-' + (i + 1))).replace(/[^\w\-]/g, '').slice(0, 40) || ('ven-' + (i + 1));
      let n = 2; const base = id; while (vistos.has(id)) id = base + '-' + (n++); vistos.add(id);
      return {
        id,
        nombre: String(o.nombre || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        maxDescuento: Math.min(50, Math.max(1, Math.round(Number(o.maxDescuento) || 10))),
        sal: /^[0-9a-f]{16,64}$/.test(o.sal) ? o.sal : '',
        hash: /^[0-9a-f]{64}$/.test(o.hash) ? o.hash : '',
        iter: Math.max(10000, Math.floor(Number(o.iter) || ITER_VENDEDOR)),
        activo: o.activo !== false
      };
    }).filter(v => v.nombre);
  }
  async function hashClaveVendedor(clave, salHex, iter) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(clave)), 'PBKDF2', false, ['deriveBits']);
    return aHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: deHex(salHex), iterations: iter }, k, 256));
  }
  const nuevaSal = () => aHex(crypto.getRandomValues(new Uint8Array(16)));
  async function identificarVendedor(clave, lista, incluirInactivos) {
    for (const v of lista || []) {
      if (!v.hash || !v.sal || (!v.activo && !incluirInactivos)) continue;
      if (await hashClaveVendedor(clave, v.sal, v.iter) === v.hash) return v;
    }
    return null;
  }
  // Descuento de vendedor: se aplica sobre el precio final del catálogo
  const precioConVendedor = (finalC, dv) => Math.round(finalC * (100 - limitarDescuento(dv)) / 100);

  /* ---------- Bolívares (tasa oficial BCV) ---------- */
  function normalizarTasa(d) {
    if (!d || typeof d !== 'object') return null;
    const t = parseNumero(d.tasa);
    if (!(t > 0)) return null;
    // Histórico de tasas publicadas (una por día, la más reciente primero)
    const vistos = new Set();
    const historial = (Array.isArray(d.historial) ? d.historial : [])
      .map(h => ({ fecha: /^\d{4}-\d{2}-\d{2}$/.test(h && h.fecha) ? h.fecha : '', tasa: Math.round((parseNumero(h && h.tasa) || 0) * 10000) / 10000, fuente: String((h && h.fuente) || '').slice(0, 80) }))
      .filter(h => h.fecha && h.tasa > 0 && !vistos.has(h.fecha) && vistos.add(h.fecha))
      .sort((a, b) => b.fecha.localeCompare(a.fecha)).slice(0, 400);
    return {
      tasa: Math.round(t * 10000) / 10000,
      fecha: /^\d{4}-\d{2}-\d{2}$/.test(d.fecha) ? d.fecha : '',
      actualizado: String(d.actualizado || ''),
      fuente: String(d.fuente || '').slice(0, 80),
      historial
    };
  }
  // Consulta en vivo la tasa oficial (respaldo cuando el panel aún no publicó la del día)
  async function consultarTasaEnVivo(ms = 6000) {
    for (const f of TIENDA.fuentesTasa) {
      const ctrl = new AbortController(); const reloj = setTimeout(() => ctrl.abort(), ms);
      try {
        const r = await fetch(f.url, { signal: ctrl.signal, headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (!r.ok) continue;
        const x = extraerTasa(await r.json());
        if (x) return { ...x, fuente: f.nombre };
      } catch (e) { /* se prueba la siguiente fuente */ }
      finally { clearTimeout(reloj); }
    }
    return null;
  }
  const hashTexto = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const esClaveAcceso = async clave => (await hashTexto(String(clave || '').toUpperCase().replace(/\s+/g, ''))) === TIENDA.hashClaveAcceso;
  const esClavePanel = async clave => (await hashTexto(String(clave || '').toUpperCase().replace(/\s+/g, ''))) === TIENDA.hashClavePanel;
  /* ---------- Conector con el panel administrativo (Apps Script) ---------- */
  const urlConector = () => String((global.VJ_CONECTOR && global.VJ_CONECTOR.url) || '').trim();
  // Con mucha demanda Apps Script rechaza ejecuciones simultáneas o el candado se agota.
  // Estas acciones son lecturas o registros idempotentes (id del intento), así que se reintentan.
  const REINTENTABLES = new Set(['ping', 'pv.stock', 'pv.registrar', 'pv.registrarRif', 'pv.listar', 'pv.analitica', 'pv.sesion', 'pv.asesores', 'pv.perfil', 'pv.perfilRif']);
  const esTransitorio = e => e.transitorio || /OCUPADO|simult|too many|demasiad|lock|timed out|Service invoked|Failed to fetch|NetworkError|Load failed/i.test(String(e.message));
  async function conectorUnaVez(url, accion, datos, ms) {
    const ctrl = new AbortController(); const reloj = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ accion, ...datos }), signal: ctrl.signal });
      let d;
      try { d = await r.json(); }
      catch (x) { const e = new Error('El conector respondió ' + r.status + '. Reintenta en unos segundos.'); e.transitorio = true; throw e; }
      if (!d || !d.ok) throw new Error((d && d.error) || ('el conector respondió ' + r.status));
      return d;
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('El conector no respondió a tiempo.');
      throw e;
    } finally { clearTimeout(reloj); }
  }
  async function conector(accion, datos, ms = 20000) {
    const url = urlConector();
    if (!url) { const e = new Error('El conector no está configurado (conector.js).'); e.sinConector = true; throw e; }
    const limite = Date.now() + ms;
    for (let intento = 0; ; intento++) {
      try {
        return await conectorUnaVez(url, accion, datos, Math.max(3000, limite - Date.now()));
      } catch (e) {
        const espera = Math.min(15000, 1000 * 2 ** intento) * (0.5 + Math.random());
        if (!REINTENTABLES.has(accion) || !esTransitorio(e) || intento >= 8 || Date.now() + espera > limite - 3000) throw e;
        await new Promise(r => setTimeout(r, espera));
      }
    }
  }
  // Bolívares de un monto en USD, redondeado al céntimo
  const bolivares = (usd, tasa) => Math.round((Number(usd) || 0) * (Number(tasa) || 0) * 100) / 100;
  const dineroBs = (n) => 'Bs. ' + bs.format(Number(n) || 0);
  function diasDesde(iso, hoy = hoyISO()) {
    if (!iso) return Infinity;
    const [a, b] = [iso, hoy].map(x => { const [y, m, d] = x.split('-').map(Number); return Date.UTC(y, m - 1, d); });
    return Math.round((b - a) / 86400000);
  }
  // Lee la tasa de respuestas JSON con formatos distintos (DolarApi, PyDolarVe…)
  function extraerTasa(datos) {
    let obj = datos;
    if (Array.isArray(obj)) obj = obj.find(x => x && /oficial|bcv/i.test(String(x.fuente || x.nombre || x.title || ''))) || obj[0];
    if (obj && obj.monitors) obj = obj.monitors.usd || obj.monitors.bcv || obj.monitors;
    if (obj && obj.price && typeof obj.price === 'object') obj = obj.price;
    const CLAVES = ['promedio', 'price', 'precio', 'valor', 'tasa', 'venta', 'usd', 'dolar'];
    const FECHAS = ['fechaActualizacion', 'fecha_valor', 'fechaValor', 'last_update', 'fecha', 'date', 'updated'];
    let tasa = NaN, fecha = '';
    (function buscar(o, prof) {
      if (!o || typeof o !== 'object' || prof > 3) return;
      for (const k of CLAVES) if (isNaN(tasa) && o[k] != null && typeof o[k] !== 'object') { const n = parseNumero(o[k]); if (n > 0) tasa = n; }
      for (const k of FECHAS) if (!fecha && o[k]) fecha = String(o[k]);
      if (isNaN(tasa) || !fecha) for (const v of Object.values(o)) if (v && typeof v === 'object') buscar(v, prof + 1);
    })(obj, 0);
    if (!(tasa > 0)) return null;
    let iso = '';
    const m1 = fecha.match(/(\d{4})-(\d{2})-(\d{2})/), m2 = fecha.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m1) iso = `${m1[1]}-${m1[2]}-${m1[3]}`;
    else if (m2) iso = `${m2[3]}-${m2[2].padStart(2, '0')}-${m2[1].padStart(2, '0')}`;
    return { tasa: Math.round(tasa * 10000) / 10000, fecha: iso };
  }

  function estadoStock(stock) {
    const n = Number(stock) || 0;
    if (n <= 0) return { clase: 'agotado', texto: 'Agotado' };
    if (n < TIENDA.stockBajo) return { clase: 'bajo', texto: n === 1 ? 'Queda 1' : `Quedan ${n}` };
    return { clase: 'ok', texto: 'Disponible' };
  }

  /* ---------- Búsqueda ---------- */
  function textoSector(sector) {
    if (!sector) return '';
    return [['Municipio', sector.municipio], ['Parroquia', sector.parroquia], ['Ruta', sector.ruta]]
      .filter(([, valor]) => valor).map(([nombre, valor]) => nombre + ' ' + valor).join(' · ');
  }
  const terminosBusqueda = q => normTexto(q).split(' ').filter(Boolean);
  function textoIndexable(p) {
    return normTexto([p.producto, p.nombreAlmacen, p.marca, p.codigo, nombreCategoria(p.categoria), p.sublinea, p.descripcion, nombreUnidad(p.unidad)].join(' '));
  }

  /* ---------- Hash git (SHA-1 de blob) para detectar versiones ---------- */
  async function shaGitBlob(textoOBytes) {
    const bytes = typeof textoOBytes === 'string' ? new TextEncoder().encode(textoOBytes) : textoOBytes;
    const cab = new TextEncoder().encode('blob ' + bytes.length + '\0');
    const todo = new Uint8Array(cab.length + bytes.length);
    todo.set(cab, 0); todo.set(bytes, cab.length);
    const h = await crypto.subtle.digest('SHA-1', todo);
    return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
  }

  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  function almacen(tipo) {
    try { const s = global[tipo]; const k = '__vj_test__'; s.setItem(k, '1'); s.removeItem(k); return s; }
    catch (e) { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; }
  }

  global.VJ = {
    TIENDA, CATEGORIAS, categoriaPorSublinea, nombreUnidad, unidadDeInventario, claveModuloCodigo, nombreCategoria, clasificar, normTexto, esc, urlSegura,
    centavos, deCentavos, dinero, dineroPartes, parseNumero, parsePorcentaje, limitarDescuento,
    firmaProducto, claveCodigo, normalizarProducto, normalizarInventario,
    normalizarPromociones, estadoPromo, promosActivas, indicePromos, hoyISO,
    precioFinal, estadoStock, normalizarEspeciales, especialesComoPromos, normalizarVendedores,
    normalizarTasa, bolivares, dineroBs, diasDesde, extraerTasa,
    conector, urlConector, consultarTasaEnVivo, esClavePanel, esClaveAcceso,
    hashClaveVendedor, nuevaSal, identificarVendedor, precioConVendedor, ITER_VENDEDOR, textoSector, terminosBusqueda, textoIndexable, shaGitBlob, debounce, almacen
  };
})(window);
