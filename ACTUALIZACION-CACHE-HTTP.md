# EDEMSA: ensayo de bloqueo nativo de Crawlee

Parche acumulable sobre la version instalada con Actualizacion_AYSAM_Aviso_Deuda.zip.
No requiere instalar dependencias adicionales. Mantiene el frontend y los otros scrapers.

## Instalar y probar
1. Cerrar el servidor si no hay una consulta activa. Hacer copia de los archivos a reemplazar.
2. Extraer el ZIP en la raiz de C:\Proyectos_Scraping.
3. Ejecutar `node --test tests/scraping.test.js tests/cache-http.test.js` (38 pruebas).
4. Ejecutar `node --test tests/cache-http-browser.test.js` (prueba exclusivamente local, sin consultas reales).
5. Para comparar, iniciar el servidor con el modo anterior: `$env:SCRAPING_EDEMSA_BLOQUEO='route'; npm start`.
   Desde otra consola ejecutar `node scripts/prueba-concurrencia.js edemsa 2 2 10 3`.
6. Cerrar el servidor con Ctrl+C, volver a iniciarlo con `$env:SCRAPING_EDEMSA_BLOQUEO='nativo'; npm start`.
   Repetir la misma prueba desde la otra consola. No ejecutar ambos servidores simultaneamente.
7. Comparar duracion, errores, intentos, etapas, `red.modosBloqueo` y `red.cacheHttp`.
   Revisar que los importes y estados de los Excel diagnosticos coincidan si los saldos no cambiaron.
8. Si el modo nativo resulta fiable y aporta una mejora, agregar `SCRAPING_EDEMSA_BLOQUEO=nativo` al .env (sin duplicar).
   Para revertir, establecer `SCRAPING_EDEMSA_BLOQUEO=route` en .env y reiniciar el servidor.
   Las variables temporales de PowerShell tienen prioridad sobre .env: `Remove-Item Env:SCRAPING_EDEMSA_BLOQUEO -ErrorAction SilentlyContinue` antes de iniciar normalmente.

## Alcance y limitaciones
- El modo estable sigue siendo route si la variable no existe o no vale nativo.
- El modo nativo llama a playwrightUtils.blockRequests de Crawlee 3.18.2, usando una lista propia de patrones graficos/tipograficos de las carpetas assets, images y fonts del origen de EDEMSA. No usa la lista por defecto de Crawlee (incluye CSS y PDF). Es deliberadamente mas limitado que el filtro anterior; puede bloquear menos recursos. No se cambia ninguna verificacion de seguridad.
- No se cambia el aislamiento: cada NIC sigue utilizando un contexto independiente. Por tanto, no se comparte cache HTTP entre cuentas y no se garantiza un ahorro apreciable entre ellas. Solo se permite reutilizacion normal dentro de cada contexto si el sitio la autoriza.
- No se guardan respuestas de deuda, cookies, URLs ni cuerpos de respuesta en las nuevas metricas. `red.cacheHttp.localesProbables` indica recursos JS/CSS del documento actual con transferSize cero y encodedBodySize positivo; no identifica si vienen de memoria, disco o service worker. `bytesTransferidos` es el total observado para ese subconjunto, no todo el trafico. `modosBloqueo.nativo` cuenta intentos configurados, no confirma por si solo que CDP haya bloqueado recursos. Los bloqueos nativos detectables se distinguen de los fallos de API.
- Ecogas y sus consultas externas no se alteran; las pruebas de EDEMSA no generan cargos de Ecogas.
- 38 pruebas unitarias verificadas. La prueba de navegador Node queda pendiente en Windows: no estan instaladas las dependencias Node en el entorno de desarrollo; una comprobacion equivalente con Chromium local fue impedida por la politica de acceso a localhost del entorno. No se ha medido una mejora real.
