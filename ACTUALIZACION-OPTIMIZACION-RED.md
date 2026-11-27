# Optimización de red y esperas (sobre Concurrencia Global)

Instalar sobre Actualizacion_Concurrencia_Global.zip: detener servidor, hacer copia de seguridad y extraer este ZIP en C:\Proyectos_Scraping aceptando reemplazos. No cambiar .env ni instalar dependencias. Frontend, caché, reportes y coordinador global sin cambios.

## Cambios
- EDEMSA: una sola lectura de pantalla por ciclo para estado, alertas y resumen; no recorre tablas antes de que aparezca el total. Solo espera los JSON auxiliares pendientes (hasta un segundo) si el saldo/detalle todavía no está verificado. Se mantienen las reglas de validación, los tiempos máximos, la paginación y la detección de verificaciones de seguridad.
- EDEMSA: conserva el filtro de imágenes, fuentes y multimedia; añade únicamente el manifiesto PWA de primera parte. No bloquea HTML, CSS, scripts ni XHR/fetch adicionales.
- Ecogas: no cambia su lógica de consulta, espera, CAPTCHA ni política de recursos. Se instrumentan los bloqueos ya existentes.
- Nueva métrica `servicios.<prestadora>.red` en los registros del servidor: recursos por tipo, bloqueos intencionales, respuestas HTTP, fallos y tiempos hasta cabeceras y fin de descarga. Solo solicitudes de primera parte observadas mientras la consulta está activa. Las solicitudes todavía abiertas cuando acaba la consulta pueden figurar sin resultado final. No se guardan URLs ni contenido, cabeceras, identificadores o tokens en estas nuevas métricas. Los tiempos HTTP incluyen efectos de red y navegador, no son tiempos puros de servidor.
- No se presupone que exista una API oficial de EDEMSA ni se implementan nuevos accesos a endpoints.

## Verificación
```
npm run test:scraping
node --test tests/crawlee-browser.test.js
npm start
```
32 pruebas unitarias aprobadas en el entorno de desarrollo. Las 4 pruebas de navegador requieren dependencias instaladas en la PC; no pudieron ejecutarse aquí. Son pruebas locales, sin solicitudes reales a prestadoras ni cargos. La cuarta usa HTML simulado para comprobar saldo cero, deuda con detalle y detección de verificación de seguridad. La mejora real de velocidad todavía no se ha medido.

Si las pruebas pasan, realizar la consulta completa desde el frontend de producción. No hacen falta más muestras de diagnóstico pagas. Marcar actualización de todas las cuentas únicamente si se desea una consulta en vivo en lugar de reutilizar la caché. Conservar la configuración de concurrencia global de la versión anterior.
