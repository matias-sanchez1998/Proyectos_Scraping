# Actualización V3 — estados verificados, métricas y reconsulta

Aplicar encima de V2. Cerrar el servidor, respaldar el proyecto y extraer el ZIP en C:\Proyectos_Scraping. No cambia dependencias, maestro, credenciales, contratos ni plantillas. No incluye datos de clientes.

## Cambios
- Ecogas: reconoce saldo cero cuando aparecen el saldo $ 0,00 sin deuda y el mensaje «Estás al día! No tienes deuda», sin filas de facturas. La ausencia de tabla por sí sola sigue siendo un error. Las entradas antiguas de caché de Ecogas con saldo cero sin marca de confirmación se vuelven a consultar en una ejecución normal; no se borra la caché.
- EDEMSA: identifica textos de verificación de seguridad como ERROR SEGURIDAD, sin reintentar automáticamente la cuenta cuando se detecta ese estado. No modifica la verificación de seguridad. NIC inválidos se registran por separado.
- AYSAM: formato de cuatro segmentos numéricos, saldo vacío si la cuenta o respuesta es inválida. Se exige listado de facturas y valores numéricos verificables. Guaymallén: errores explícitos también dejan saldo vacío. Se corrige la presentación de errores de caché en el resumen general. Los totales siguen siendo sumas de saldos conocidos, no confirmación de ausencia de deudas si hay datos pendientes.
- Excel: encabezados incluyen la unión de columnas de todas las filas (antes solo se usaba la primera).
- Métricas: duración por prestadora y total; cuentas únicas correctas, errores recuperables, inválidas y revisión manual; intentos y reintentos observados. En el diagnóstico también se guarda metricas.json. Muestreo aproximado de CPU y RAM del equipo y del proceso Node cada segundo; RSS Node no incluye los procesos Chromium. No permite atribuir el uso de Chromium a cada prestadora.
- Reconsultar errores: botón disponible tras una ejecución completada sin fallos generales, con al menos un error recuperable. Solo para maestro local sin cambios (verificado por hash); usa la misma configuración/muestra y conserva filas correctas del último resultado en memoria. Los errores de seguridad y las cuentas inválidas no se reconsultan. Si se reinicia el servidor, cambia el maestro, se cancela o falla una ejecución a nivel de servicio, hay que iniciar una nueva consulta. La reconsulta diagnóstica escribe en nueva carpeta los reportes completos de las prestadoras que reconsultó; los demás permanecen en la carpeta previa. Las pruebas no actualizan la caché de producción. No reintenta consultas de Ecogas automáticamente. El botón requiere confirmación operativa del usuario mediante clic; las consultas en vivo pueden generar cargos del proveedor externo.

## Prueba
1. npm run test:scraping (14 pruebas unitarias).
2. node --test tests/crawlee-browser.test.js (2 pruebas de integración locales ya incluidas en V2).
3. npm start
4. En el panel, EJECUTAR TODOS, Crawlee en EDEMSA y Ecogas, diagnóstico activado, 5 cuentas. Verificar los Excel y metricas.json en resultados/diagnosticos. Revisar particularmente que las dos cuentas anteriormente sin deuda aparezcan AL DÍA con cero confirmado.
5. Si hay errores recuperables, probar Reconsultar errores. No repetir consultas completas innecesariamente. Revisar datos privados antes de compartir diagnósticos.

Validación en el entorno de preparación: 14 pruebas unitarias exitosas y comprobación de sintaxis JS del backend y scripts del panel. No se instalaron dependencias ni se ejecutaron navegadores o consultas reales aquí. Las reglas se basan en las capturas y resultados anteriores, no en una consulta actual de la web de las prestadoras. Concurrencia y vencimiento de caché sin cambios. No se modifica la heurística de importes de Ecogas ni se programa una ejecución por horario.
