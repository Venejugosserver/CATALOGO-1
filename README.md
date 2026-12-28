# Digimarket · Catálogo Venejugos en GitHub Pages

Catálogo de productos con promociones del mes, fotos y pedidos, más un panel de administración con **dos fases de trabajo**. El catálogo se publica en GitHub Pages. El registro de órdenes utiliza un conector privado en Google Apps Script.

| Archivo / carpeta | Para qué sirve |
|---|---|
| `index.html` | Catálogo público (lo que ven los clientes). |
| `admin.html` | Panel de administración con dos fases de trabajo. |
| `precios.json` | Productos: código, nombre, marca, categoría, precio, descuento, stock, fotos. |
| `promociones.json` | Promociones del mes: banner, fechas, % de descuento y productos. |
| `especiales.json` | Descuentos especiales del mes: un producto, %, fechas y descripción propia. |
| `tasa.json` | Tasa oficial BCV publicada (bolívares por USD), su fecha y su fuente. Si no existe, el catálogo muestra solo dólares. |
| `vendedores.json` | Vendedores que autorizan descuentos en el carrito: nombre, tope y huella cifrada de su clave. |
| `tienda.css`, `admin.css`, `*.js` | Estilos y lógica. `comun.js` tiene la configuración de la tienda; `legal.js`, los datos legales. |
| `terminos.html`, `privacidad.html`, `cookies.html` | Documentos legales que se aceptan al entrar. |
| `*.woff2`, `html2canvas.min.js`, `xlsx.full.min.js` | Tipografías y librerías alojadas en el propio sitio; sus licencias en `OFL-*.txt` y `LICENSE-*.txt`. |
| `conector.gs`, `conector.js` | Conector (Google Apps Script) entre el catálogo y el panel: prepedidos, histórico de descuentos y de tasas BCV, y aceptaciones. `conector.js` lleva su URL. |
| `pedidos-vendedores.js`, `pedidos-servidor/` | Panel dentro de Administración y módulos privados del conector. |
| `consentimientos.gs` | Versión anterior del registro de aceptaciones; ya no hace falta si instalas el conector. |
| `CUMPLIMIENTO.md` | Informe legal y técnico, con los puntos que debe revisar un abogado. |
| `img/productos/`, `img/promociones/` | Fotos que sube el panel (se crean solas al publicar). |

> Todos los archivos van sueltos en la raíz del repositorio, excepto las fotos, que el panel guarda en `img/productos/` e `img/promociones/`.

---

## 1. Publicar el sitio

1. Sube el contenido de esta carpeta a la raíz de tu repositorio (ej. `digimarket-precios`).
2. En el repo: **Settings → Pages → Deploy from a branch → `main` / `(root)`**.
3. En 1–2 minutos queda en `https://TU-USUARIO.github.io/digimarket-precios/` y el panel en `…/admin.html`.

## 2. Aceptación de documentos (sin nombre)

La primera vez que alguien abre el catálogo o el panel aparece la ventana **“Antes de entrar a Digimarket”**. Tiene dos casillas separadas y sin marcar, una para los Términos y otra para la Política de privacidad, y no pide el nombre. Se registra la fecha y hora de cada casilla, la versión de cada documento, si se abrió cada enlace, el navegador y un identificador aleatorio del equipo.

- **Datos de la empresa:** se editan solo en `legal.js` y se rellenan solos en los tres documentos y en el pie del sitio.
- **Cambiar un documento:** edita su texto y sube su número en `version` dentro de `legal.js`. El sitio pedirá aceptarlo de nuevo a todos.
- **Registro central (opcional):** sigue las instrucciones al inicio de `consentimientos.gs` y pega la URL `/exec` en `registroUrl` de `legal.js`. Mientras esté vacío, la constancia queda solo en cada navegador. Los registros guardados localmente se envían solos cuando lo actives.
- **Retiro:** el enlace “Retirar mi consentimiento” del pie borra la aceptación y el pedido guardado, y registra la fecha del retiro.

## 3. Las dos fases del panel

| Fase | Tareas |
|---|---|
| **Inventario** | Pedidos vendedores, maestro de clientes, productos, descripciones, visibilidad, precios, existencias, categorías, descuentos, promociones, Excel y respaldos. |
| **Visuales** | Fotos, galerías y banners de promociones. |

- El equipo utiliza una clave de acceso compartida para elegir la fase. Los descuentos del carrito se autorizan por separado.
- El botón **Salir** cierra la fase. Cada fase ve solo sus pestañas.

### Pueden trabajar al mismo tiempo

Al publicar, el panel **lee la versión más reciente de GitHub** y aplica encima **solo los campos de su fase**. Si Visuales sube fotos mientras Inventario cambia precios, ninguno pisa al otro. Cada publicación es un único commit (`[Inventario] …` o `[Visuales] …`): o se publica todo o nada.

## Paso entre el catálogo y el panel administrativo

- El botón **Admin** abre el panel después de validar la clave de acceso. Elige **Inventario** o **Visuales**.
- La tienda ofrece **Admin** y **Mi pedido**. El formulario interno de pedidos se carga exclusivamente al abrir **Admin → Inventario → Pedidos vendedores**. Las direcciones anteriores llevan a Administración. Para ver órdenes, además del acceso a Admin se necesita un acceso privado de pedidos válido.
- **Catálogo** vuelve a la tienda y **Salir** cierra la sesión del panel.

## Descuento del responsable en el carrito

En “Mi pedido” cada producto tiene, junto al precio, la casilla **“Desc.”** y el campo **%**. Están bloqueados hasta que alguien escribe el **responsable** del descuento y una clave, y pulsa “Desbloquear”:

- **Clave de un vendedor** registrado en el panel (pestaña Vendedores): el responsable es ese vendedor y el tope es el suyo.
- La **clave general de descuento** identifica al responsable por el nombre escrito y admite hasta 50 % por producto (`topeClavePanel` en `comun.js`).

Además, debajo de los productos está **“Descuento sobre el pedido”**: un % que se aplica al total después de los descuentos por producto, con el mismo tope. El detalle del pedido muestra el descuento por producto, el descuento sobre el pedido y el **descuento total del pedido** (en dólares, % del subtotal y bolívares). Todo queda en el prepedido registrado y en el histórico del panel (tabla “Histórico de prepedidos”, gráficos e indicadores, y el Excel).

Al tocar la casilla bloqueada, el carrito lleva al campo de la clave. El responsable aparece en el carrito, en el pedido descargado o copiado, y en el historial del panel.

## Bolívares

Cada precio muestra su equivalente en bolívares con la tasa BCV que publica el panel (botón “Tasa BCV”). Si el panel aún no publicó la tasa de hoy, el catálogo consulta la tasa oficial en vivo (DolarApi o PyDolarVe) y actualiza el importe y la fecha. Con los datos del ejemplo, se lee «(tipo de cambio oficial bcv): Bs. 948,97 por $ al 23/12/2026».

## Pedidos vendedores y maestro de clientes

El cliente busca su RIF en el carrito, verifica el nombre que devuelve el maestro y confirma al vendedor antes de enviar el pedido. El vendedor de la factura proviene de **ASESOR ACTUAL**. La ficha y el comprobante usan **ZONA**, el sector formado por **MUNICIPIO**, **PARROQUIA** y **RUTA**, y el **Día de visita** de la columna **H** de ese perfil. Para un alta, el buscador ofrece los vendedores con clientes en la zona elegida. En **Admin → Inventario → Pedidos vendedores** se muestran las órdenes por fecha. Cada asesor tiene acceso a las suyas. Administración puede consultar todo el historial, revisar cambios, editar y anular.

El maestro se carga desde **Inventario → Maestro de clientes**. El archivo original se lee en el navegador y se transmiten el RIF, código, nombre, zona, sector, asesor y día de visita. El servidor cifra los perfiles y los pedidos antes de guardarlos. Los comprobantes que el usuario exporta contienen los datos visibles de la orden.

### Consulta de visitas desde Administración

1. Abre **Admin → Inventario → Maestro de clientes**. Selecciona el Excel completo y verifica **H · Día de visita** en la hoja **MAESTRO CLIENTES**. Si el encabezado cambió, revisa el aviso y selecciona la columna antes de continuar.
2. Revisa los totales y corrige las filas señaladas. Se aceptan «Miércoles», «Mié.» y «Lun / Jue». Si los días son números, elige la numeración que utiliza el archivo. Las filas sin día válido requieren confirmación explícita. Descarga la distribución del Excel si quieres conservar el resumen.
3. Pulsa **Activar maestro cifrado** con tu acceso de administración. La carga sustituye el maestro completo. El archivo y el selector de columna se procesan en el navegador.
4. En **Admin → Inventario → Pedidos vendedores** escribe tu acceso privado. El servidor valida el acceso y limita las consultas a las órdenes autorizadas. Al terminar pulsa **Cerrar sesión**.
5. En **Calendario y analítica → Visitas programadas**, elige una fecha para ver su ruta. La primera visita del maestro que coincida con el día de registro en Caracas o un día posterior determina la fecha. Un pedido del martes 29/12/2026 con visita los lunes queda para el 04/01/2027. Con visitas los lunes y miércoles queda únicamente para el 30/12/2026. Si se registra el propio día de visita, queda para ese día.
6. En **Órdenes por fecha → Día de visita**, elige un día de la semana o **Todas las visitas**. Desde y Hasta delimitan la visita programada. Para consultar una sola fecha, repítela en ambos campos. La tabla muestra también el registro original. Los totales excluyen anulados y la ficha muestra la visita en la nota del pedido.
7. **Día del pedido** y **Fecha del pedido** consultan el registro original. Los indicadores de ventas mantienen esa fecha. **Sin asignar** agrupa por registro las órdenes que carecen de visita. Si se recupera una visita de un perfil coincidente, el panel indica «Maestro actual».
8. Pulsa **Visitas programadas del mes** o **Actualizar visitas** para calcular la agenda. Si faltan días, verás hasta cinco pedidos pendientes en el calendario. **Ver sin asignar** abre la consulta completa. Desde Inventario, pulsa **Revisar maestro de clientes** para comparar la columna H del Excel con el día activo. Cuando actives el maestro completo, la sesión abierta de Pedidos volverá a consultar la agenda.

**Instalación y recuperación del histórico:** [Configurar el conector privado](pedidos-servidor/INSTALACION.md).

## 4. Conectar con GitHub (una vez por persona)

1. GitHub → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate**.
2. *Repository access*: solo este repositorio. *Permissions → Contents*: **Read and write**. Pon una fecha de expiración.
3. En el panel, pestaña **Conexión y respaldo**: usuario, repositorio, rama (`main`) y token → **Guardar y probar conexión**.
   Si el sitio está en `usuario.github.io/repo`, usuario y repositorio se completan solos.

El token se guarda solo en ese navegador (y se borra al cerrar la pestaña, salvo que marques "Recordar").

## 5. Fase Inventario

- **Productos:** edita directo en la tabla (precio acepta `2,50` o `2.50`). Si un precio cambia más de 5 veces, pide confirmación. El lápiz abre el detalle (descripción, módulo). Selecciona varios para aplicar descuento, categoría, destacado o añadirlos a una promoción.
- **Promociones del mes:** "+ Promoción de este mes" crea una con fechas del 1 al último día. Agrega productos buscando por nombre, marca, código o ID ("Agregar todos" suma los resultados). El banner lo carga Visuales.
- **Descuentos especiales:** pestaña propia. Cada uno es un producto con su porcentaje, sus fechas y una descripción aparte (máx. 180 caracteres). Los activos aparecen en el banner **“Descuentos especiales del mes”** del catálogo, que rota solo cada 5,5 segundos con transición, se detiene al pasar el cursor o al tocarlo, y tiene botón de pausa. No se permiten dos descuentos especiales activos para el mismo producto en fechas que se crucen. Vencen solos.
- **Vendedores:** pestaña propia. Cada vendedor tiene nombre o alias, una clave (mínimo 6 caracteres, distinta a la de los demás) y un tope de descuento por producto (1–50 %). En el carrito, la sección **“Descuento de vendedor”** está bloqueada: el vendedor escribe su clave y se habilita en cada producto una casilla para aplicar un descuento adicional, que no puede pasar de su tope. Al pulsar “Bloquear”, los descuentos quedan fijos. El pedido (imagen y texto) indica quién los autorizó. Tras 5 claves incorrectas, se bloquea 30 segundos.
- **Tasa BCV y precios en bolívares:** el botón **“Tasa BCV”** de la barra superior muestra la tasa publicada y su fecha (en amarillo si no es de hoy). Al abrirlo consulta la tasa oficial del día, la compara con la anterior y la aplicas con “Usar esta tasa”; si la consulta falla, escríbela a mano (acepta `245,6712`). Se publica con “Publicar cambios”. El catálogo muestra entonces cada precio también en bolívares (tarjetas, detalle, banner, carrito, total y pedido descargado), con un indicador de la tasa y su fecha. Si la tasa tiene más de 4 días, el indicador se pone en amarillo y el panel lo avisa al publicar. Antes de publicar, confírmala en [bcv.org.ve](https://www.bcv.org.ve/): la consulta automática usa DolarApi y PyDolarVe, servicios públicos que replican la tasa del BCV (el sitio del BCV no permite leerla desde el navegador). Las fuentes se cambian en `comun.js`, en `fuentesTasa`.
- **Descuentos desde Excel:** columna de código/ID/producto + columna de descuento (`15`, `15%` o `0,15`).
- **Cargar inventario (pestaña):** sube el archivo **INVENTARIO GENERAL** tal como sale del sistema (Módulo, Código, Productos, Unidad, Stock, Precio, Unidad de Negocio, Sublínea). El panel lo reconoce solo, toma la “Unidad de Negocio” como marca, guarda la unidad de venta (se muestra en el catálogo como Caja, Display, Kg…) y la sublínea, y asigna la categoría de los productos nuevos según su sublínea. Empareja por módulo + código (el mismo código puede existir en MobilVendor y en Módulo B). En el modo recomendado, **Inventario completo**, lo que no venga en el archivo queda agotado (stock 0) sin perder su foto. Cargar el mismo archivo dos veces no duplica nada.
- **Importar Excel:** detecta solas las columnas aunque el encabezado no esté en la fila 1. Empareja cada fila por **ID → código → nombre + marca**, así no se pierden fotos ni se cruzan productos. Muestra antes de aplicar: cuántos cambian, precios que suben/bajan, filas repetidas y errores con su número de fila real. Modos: *Actualizar y agregar*, *Solo precios y stock*, *Reemplazar lista completa*.
- **Descargar catálogo en Excel:** edítalo y vuelve a subirlo (incluye la columna ID, que es la forma más segura de emparejar).

### Ocultar y recuperar productos

En **Inventario → Productos**, marca **Ocultar del catálogo** o selecciona filas y usa el botón de lote. El filtro **Ocultos del catálogo** permite encontrarlos para volver a mostrarlos. Revisa y pulsa **Publicar cambios**. Las fotos, las existencias, los descuentos y los pedidos previos se conservan.

El catálogo excluye las fichas ocultas del listado, las búsquedas, las promociones y los enlaces individuales. Los datos permanecen en el archivo público `precios.json`. Evita guardar información confidencial en esos campos.

Para aplicar la validación a los pedidos enviados desde pestañas antiguas, actualiza [Pedidos.gs](pedidos-servidor/Pedidos.gs) en la implementación existente de Apps Script y publica una nueva versión con la misma URL. Ver [instalación](pedidos-servidor/INSTALACION.md). El servidor rechaza agregar unidades ocultas y permite reducir o anular pedidos anteriores.

### Descripciones vinculadas al inventario

1. En **Inventario → Descripciones**, busca por nombre, marca, código, módulo o ID. Compara los datos de la izquierda con el nombre y la descripción que verá el cliente.
2. Escribe el nombre comercial y los detalles para el cliente. El panel guarda un borrador local. **Usar textos del inventario** recupera los textos originales de esa ficha. Para hacerlos visibles, usa **Publicar cambios**.
3. En **Cargar inventario** revisa **Textos personalizados que se conservan**. El panel vincula por ID, por código y módulo o por una coincidencia única del nombre original compatible con la marca y el módulo. Si hay dudas, corrige las filas señaladas antes de usar **Inventario completo** o **Reemplazar lista completa**.
4. Si el Excel trae solo **Descripción** como nombre, esa columna identifica el producto. Si trae **Productos** y **Descripción**, la segunda aporta el detalle de inventario. La carga normal conserva los textos personalizados. Para cambiarlos desde un Excel, elige **Solo presentación**.

### Nombre comercial, descripción y unidad de venta

En **Inventario → Productos → Editar**, el nombre de almacén identifica el artículo en las cargas. El nombre comercial opcional se muestra en el catálogo, en el carrito y en los pedidos nuevos. La descripción aparece en el detalle. El campo **Unidad de venta** admite tanto las opciones sugeridas como una presentación escrita por el operador. El filtro **Sin unidad de venta** reúne las fichas pendientes de completar.

En las cargas de inventario, las bebidas conservan la medida del archivo y los chocolates y galletas Nestlé, incluidos los de Savoy, se muestran como **Bulto-ristra**. Los demás artículos se muestran como **Unidad**. El cambio de etiqueta conserva el precio y la cantidad. El editor y el Excel permiten consultar la medida de almacén. Las correcciones manuales de unidad prevalecen en cargas posteriores. Estos campos forman parte del catálogo público de GitHub.

Para actualizar estas fichas en lote, descarga el catálogo actual en Excel y completa **Nombre comercial**, **Descripción** o **Unidad**. En **Cargar inventario** elige **Solo presentación**, selecciona el archivo y comprueba la vista previa. Identifica cada fila por ID o por módulo y código. Los campos vacíos conservan el valor previo. Pulsa **Aplicar al panel → Publicar cambios → Publicar ahora**.

## 6. Fase Visuales

- **Fotos de productos:** tarjetas con los productos sin foto primero. Toca o arrastra una imagen para la foto principal; "Galería" para varias fotos.
- **Fotos repetidas:** el panel detecta cuando dos productos tienen exactamente la misma foto. Al subir una foto que ya pertenece a otro producto pide confirmación, y el indicador y filtro **“Foto repetida”** muestra los casos existentes para revisarlos.
- **Fotos en lote:** nombra cada archivo con el código, el ID o el nombre exacto del producto (`587.jpg`, `7UP-15.png`). Solo se aceptan coincidencias exactas; las demás se asignan a mano con un selector.
- **Banners de promociones:** imagen para computador (1600 × 460 px) y, opcional, para teléfono (1080 × 810 px). Sin imagen, el catálogo muestra un banner de texto con los colores de la marca.
- Todas las fotos se optimizan en el navegador (máx. 900 px, WebP) y las que se reemplazan se borran del repositorio al publicar.

## 7. Regla de precios

Hay una sola función de precio para todo el sitio (`VJ.precioFinal` en `comun.js`), calculada en centavos. Si un producto tiene descuento propio y además está en una promoción activa, **se aplica el mayor de los dos**.

## 8. Protecciones contra cruces

- Cada producto tiene un **ID interno que nunca cambia**; toda edición se aplica por ID, no por posición en la tabla.
- Códigos repetidos bloquean la publicación; nombre + marca repetidos y precios en 0 se avisan.
- El carrito del cliente guarda una "firma" de cada producto: si un ID pasa a ser otro artículo, se quita en vez de mostrar el producto equivocado. Si cambió el precio o se agotó, se avisa.
- Si cierras la pestaña con cambios sin publicar, quedan como borrador en ese equipo.

## 9. Cambiar las claves

La administración debe coordinar los cambios de acceso entre el catálogo y el conector. Mantén las claves y los tokens fuera del repositorio y de la documentación pública.

## 10. Seguridad: lo que conviene saber

El sitio no carga nada de terceros: tipografías (Bricolage Grotesque y Hanken Grotesk) y librerías (html2canvas y SheetJS) están en el propio repositorio, y cada página tiene una política de seguridad de contenido que solo permite cargar recursos del sitio y conectarse con GitHub y, si lo activas, con Google Apps Script.

Las claves de los vendedores se guardan con PBKDF2 (150 000 iteraciones y sal propia), así que adivinarlas a partir de `vendedores.json` es costoso, pero no imposible si son cortas: usa claves de 8 caracteres o más que combinen letras y números. Los descuentos de vendedor se aplican en el equipo del cliente; antes de confirmar un pedido con descuento, verifica con el vendedor que lo autorizó.

Las claves de fase son una barrera de organización, no de seguridad real: el sitio es estático y su código es visible para cualquiera. Quien sabe programar podría saltarse la pantalla de acceso. **La protección real es el token de GitHub**: sin un token válido nadie puede publicar.

GitHub no permite limitar un token a una sola carpeta, así que la separación entre Inventario y Visuales la impone el panel, no GitHub. Recomendaciones: un token distinto por persona, con expiración corta, y revocarlo si alguien deja el equipo. Para acceso realmente restringido haría falta un hosting con autenticación de servidor.

## 11. Personalizar

En `comun.js`, objeto `TIENDA`: nombre, eslogan, umbral de stock bajo y `whatsapp` (ej. `'584141234567'`). Con número, el pedido muestra "Enviar por WhatsApp".

## 12. Pantallas probadas (sin desbordes)

- **Teléfonos:** 320×568, 360×640, 360×800, 375×667, 390×844, 393×873, 412×915, 414×896, 428×926, 430×932.
- **Tabletas:** 600×960, 768×1024, 800×1280, 810×1080, 820×1180, 834×1112, 834×1194, 1024×1366, 1280×800, 1024×768.
- **Computadores:** 1280×720, 1366×768, 1440×900, 1536×864, 1600×900, 1680×1050, 1920×1080, 2048×1152, 2560×1440, 3840×2160.

Las pruebas se hicieron con un navegador automatizado. Conviene revisarlo también en un teléfono real (teclado abierto, muesca, gestos), porque la emulación no reproduce todo.

## 13. Pruebas de catálogo y pedidos

Consulta [el informe de pruebas locales con 3.000 usuarios](tests/CARGA.md) para ver los escenarios, resultados y pasos de reproducción.
