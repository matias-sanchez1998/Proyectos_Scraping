# V4.1 — Corrección AYSAM

Requiere V4 instalada. Cerrar el servidor antes de reemplazar los archivos. Extraer en C:\Proyectos_Scraping manteniendo las rutas. No requiere instalar dependencias.

La variante de respuesta exitosa sin `facturas` solo se reconoce como SIN DEUDA si coincide con los indicadores explícitos observados: `infoDeuda: false`, estado Sin Deuda, deuda vencida $0,00, sin plan ni próximo vencimiento, y objeto deuda con el enlace al informe. Las demás respuestas sin listado siguen siendo errores. Se conserva la lógica existente cuando hay un listado de facturas. No se guardan los enlaces de la respuesta ni los datos de la cuenta de prueba en el código.

Pruebas: `npm run test:scraping` (23 casos). Iniciar con `npm start`. Ejecutar solo AYSAM con diagnóstico y 5 cuentas; o usar la reconsulta del último diagnóstico AYSAM si sigue disponible tras reiniciar y el maestro no cambió. Los resultados diagnósticos no alteran los Excel de producción. Verificar 3 cuentas exitosas, 2 que no corresponden, 0 fallidas, si la situación no cambió. No se efectuaron consultas reales al preparar esta corrección.
