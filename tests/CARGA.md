# Validación local del catálogo y los pedidos

**23 de diciembre de 2026 · Base 404079f · Node.js 24.24.0**

**El pico de 3.000 pedidos simultáneos queda pendiente de resolver.** En la simulación más exigente, 22 sesiones agotaron los reintentos de consulta del perfil y 1.894 usaron el stock publicado como respaldo. El ensayo distribuido completó los 3.000 pedidos.

| Escenario | Resultado | Tiempo del 95 % de los casos exitosos |
| --- | --- | --- |
| 3.000 conexiones HTTP locales simultáneas | 3.000 descargas completas, 81.000 respuestas correctas | Hasta 11,31 s por visita |
| 3.000 sesiones iniciadas juntas con consulta de stock, RIF y pedido | 2.978 pedidos registrados, 22 fallos de perfil | Hasta 16,69 s por sesión |
| 3.000 sesiones iniciadas en 60 s con los mismos pasos | 3.000 pedidos registrados, 0 fallos | Hasta 73 ms por sesión |

Cada fila corresponde a una ejecución independiente. Los tiempos dependen del equipo, de la carga y de las esperas aleatorias entre reintentos.

## Alcance

- El servidor HTTP y los clientes corrieron en el mismo equipo. Se retuvo la primera respuesta hasta coincidir las 3.000 conexiones. Cada cliente pidió 27 archivos en secuencia con una conexión persistente, 357.681 bytes de contenido por visita, incluidos 8 archivos de fotos, las fuentes y los datos. El servidor comprimió el texto con gzip antes de empezar. El tiempo incluye la espera inicial. Se verificaron los estados HTTP y el tamaño de las respuestas.
- Las sesiones de pedidos ejecutaron el cliente de `comun.js` y la lógica de Apps Script en Node, con datos ficticios de 3.000 clientes y 998 productos, caché inicial preparada y 20 ms de espera simulada por llamada admitida. Se limitó la admisión a 30 solicitudes en curso. El simulador devuelve «OCUPADO» cuando no hay cupo. Los reintentos aplican los plazos del catálogo. Si falla la lectura inicial, se conserva el stock publicado y el servidor verifica el pedido al recibirlo.
- En la ráfaga se rechazaron temporalmente 9.797 intentos de stock y 4.442 de perfil, incluidos los reintentos. Se verificó la numeración única de los 2.978 pedidos registrados y quedaron 22 de las 3.000 unidades iniciales. En la prueba escalonada se consumieron exactamente 3.000 unidades.
- Las pruebas no enviaron tráfico a producción. Los dobles de Google Sheets, las propiedades, la caché y el bloqueo no reproducen la latencia o la contención del servicio real. Se excluyeron los consentimientos, los proveedores de tasa, la red móvil y la escritura en hojas reales.

## Fluidez y administración

Las 21 pruebas funcionales pasaron. El catálogo publicado contenía 998 artículos. Se reconstruyó un Excel con sus datos de almacén y se reconocieron las 998 fichas sin duplicados, altas ni bajas. Otra prueba repitió dos veces un Excel de muestra con nombres personalizados y productos sin código. Se verificó la publicación con una foto concurrente mediante un servicio GitHub simulado.

Con el DOM de prueba se midieron 20 cambios de página, con un percentil 95 de 61,6 ms. Se verificaron los filtros en modos de escritorio y móvil simulados, los descuentos, los enlaces a productos ocultos y la conservación de la cantidad durante la consulta BCV. La prueba excluye composición, pintura, decodificación de fotos y gestos reales. Queda pendiente medir la experiencia en dispositivos físicos con red móvil.

## Reproducción

Ejecutar en una copia completa del repositorio con Node 24, incluyendo las fotos. LinkeDOM se usa solo durante las pruebas. La prueba HTTP necesita al menos 6.000 descriptores de sockets más los del proceso.

```sh
npm install --no-save --no-package-lock linkedom@0.18.15
node --test tests/*.test.cjs tests/interfaz.mjs
node tests/carga-catalogo.cjs 3000
node tests/carga-pedidos.cjs 3000 20 0
node tests/carga-pedidos.cjs 3000 20 60000
```

El simulador de pedidos devuelve código de salida 1 si alguna etapa agota los reintentos, aunque el stock de respaldo permita continuar. Los tres parámetros indican usuarios, latencia por llamada y ventana de inicio, las dos últimas en milisegundos.

## Antes de convocar a 3.000 clientes

1. Usar alojamiento apto para transacciones comerciales. Revisar las [restricciones de GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), que incluyen un límite orientativo de 100 GB de tráfico al mes y restricciones comerciales.
2. Actualizar `pedidos-servidor/Pedidos.gs` en la implementación existente. Apps Script [documenta](https://developers.google.com/apps-script/guides/services/quotas) 30 ejecuciones simultáneas por usuario y 1.000 por script. La aplicación está diseñada para ejecutarse como propietario. Las escrituras de pedidos comparten un bloqueo global.
3. Para picos simultáneos, separar la lectura de existencias mediante una caché compartida con invalidación y trasladar la reserva de stock y el registro a un servicio con operaciones transaccionales e identificadores de pedido idempotentes. Evitar el bloqueo de todos los pedidos por una sola escritura.
4. Repetir ambas cargas en un entorno de ensayo con las mismas cuotas, base de datos y configuración que producción. Verificar los tiempos, los errores, las reservas, las anulaciones y los duplicados. Medir aparte el tiempo hasta que las fotos se ven y la respuesta a los toques en un teléfono.
