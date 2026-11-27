# Corrección de la prueba de navegador de EDEMSA

Aplicar sobre Actualizacion_Optimizacion_Red.zip. Este parche solo reemplaza `tests/crawlee-browser.test.js`.

La página simulada anterior no declaraba la codificación de caracteres. Eso puede alterar los rótulos «Dirección del suministro» y «Período», dando un error de datos faltantes. La prueba ahora declara UTF-8 en la respuesta HTTP y en el documento HTML, verifica el domicilio y el charset, y distingue los tres casos en el error.

No se modifica el scraper, el frontend, las credenciales, los filtros de red, ni la configuración de concurrencia.

Verificar desde PowerShell, en C:\Proyectos_Scraping:

```
node --test --test-name-pattern="EDEMSA interpreta pantalla confirmada" tests/crawlee-browser.test.js
node --test tests/crawlee-browser.test.js
```

Las 32 pruebas unitarias pasaron localmente. Se comprobó también el extractor de pantalla con Chromium local usando un DOM simulado (saldo cero, deuda con detalle y detección de seguridad), sin tráfico HTTP. La prueba de integración completa con las dependencias de Windows y su navegación interceptada queda pendiente. No se realizaron consultas reales.
