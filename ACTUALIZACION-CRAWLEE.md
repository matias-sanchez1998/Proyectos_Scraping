# Actualización: Crawlee y consultas en paralelo

Esta actualización contiene exclusivamente los archivos de código nuevos o modificados sobre el ZIP original Proyectos_Scraping-main (commit 596086ec92397b793646255a072cc98f82854a2d). No incluye ni modifica datos, contratos, plantillas, resultados, caché ni el archivo `.env`.

## Instalación (Windows)

1. Detener el servidor (Ctrl+C). Hacer una copia de seguridad de la carpeta original completa. Para probar sin modificar producción, aplicar la actualización a esa copia.
2. Extraer el contenido de este ZIP en la raíz del proyecto, junto a `index.js`, conservando las rutas y aceptando reemplazar los archivos. Si se modificaron esos archivos desde la versión original, comparar antes de reemplazarlos.
3. Abrir PowerShell en esa carpeta. Node.js >= 22.12.0 (requisito del proyecto original).

```powershell
npm install
npx playwright install chromium
npm run test:scraping
node --test tests/crawlee-browser.test.js
npm start
```

`npm install` actualizará el package-lock.json existente con Crawlee 3.18.2. No usar `npm ci` antes de actualizar el lockfile. Si npm no puede instalar las dependencias originales, conservar la copia de seguridad y revisar el error exacto.

4. Abrir http://localhost:3000 y seleccionar EJECUTAR TODOS. Los cuatro servicios se inician en paralelo. Los archivos Excel y las rutas existentes se conservan.
5. Para una prueba de datos reales, utilizar primero una copia del maestro con unas pocas filas de cuentas autorizadas. Comprobar manualmente los importes con los portales, incluido un caso sin deuda, uno con deuda y uno con error. Limpiar la caché correspondiente desde el panel **solo en la copia de prueba** si se desea forzar una consulta en vivo. Ecogas utiliza el CapSolver ya configurado y puede tener costo. No borrar la caché de producción para realizar esta prueba.

## Configuración opcional (.env)

Conservar la configuración existente. Si se desean modificar los límites, añadir o editar estas variables (no duplicarlas):

```dotenv
EDEMSA_CONCURRENCIA=2
ECOGAS_CONCURRENCIA=2
EDEMSA_TIMEOUT_MS=75000
```

Cada navegador puede atender hasta 3 cuentas simultáneas; Crawlee puede reducir la concurrencia según la carga. AYSAM y Guaymallén conservan sus consultas HTTP secuenciales dentro de cada servicio. EDEMSA reintenta una vez; Ecogas no reintenta automáticamente. Las cachés conservan sus reglas de vigencia anteriores (EDEMSA, 6 horas por defecto; las demás, hasta borrado manual). Las consultas se ejecutan en paralelo al pulsar el botón; no se programaron ejecuciones periódicas.

## Cambios

- `src/core/crawleeConsultas.js`: cola por ejecución, Chromium con contextos separados, límites y resultados por cuenta única; no se pretende guardar datos de Crawlee de forma persistente.
- `src/core/ejecutarServicios.js`: orquestación con Promise.allSettled, progreso separado y errores parciales.
- `src/scrapers/edemsa.js`, `ecogas.js`: integración con Crawlee conservando las funciones de consulta originales y los formatos de caché/Excel; si no aparece la tabla de Ecogas, registrar error en lugar de saldo cero.
- `src/scrapers/aysam.js`, `guaymallen.js`: progreso tras completar cada fila y omisión de marcadores de cuenta vacía.
- `index.js`: coordinación de ejecución, bloqueo de consultas simultáneas y limpieza de archivos temporales, resumen de errores y estado de Ecogas no confirmado.
- `public/index.html`: porcentaje global (promedio de los porcentajes de servicios seleccionados) y detalle por servicio.
- `tests/scraping.test.js`: pruebas unitarias sin red ni dependencias externas.
- `tests/crawlee-browser.test.js`: prueba de integración con un servidor HTTP local sin acceder a prestadoras ni CapSolver.

## Validación y límites

Se aprobaron las cuatro pruebas unitarias y `node --check` de los JS modificados, incluido el JavaScript de la interfaz. La prueba de integración con Chromium y las consultas reales a las prestadoras no se ejecutaron: el entorno de preparación no pudo acceder a npm. Por ello el lockfile original no se actualizó y la instalación debe realizarse localmente. No se midieron tiempos ni consumo de RAM reales. La lógica preexistente de extracción de montos de Ecogas no se reemplazó; debe verificarse contra el portal. La caché antigua de Ecogas puede contener resultados de versiones anteriores. No se introdujeron cambios en la gestión de contratos.

Para volver atrás, detener el servidor y restaurar la copia de seguridad completa (incluido package.json y package-lock.json); reinstalar las dependencias si corresponde.
