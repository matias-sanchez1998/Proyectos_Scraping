# Actualización: concurrencia global de navegador

Requiere la versión de producción (V4.1 + Actualizacion_Produccion_Concurrencia.zip).
Detener el servidor, respaldar el proyecto y extraer encima de C:\Proyectos_Scraping.
No contiene datos, informes, credenciales, maestro ni cambios de frontend o dependencias.

## Configuración recomendada en .env (editar las líneas existentes, no duplicarlas)

```
SCRAPING_EDEMSA_CONCURRENCIA=2
SCRAPING_ECOGAS_CONCURRENCIA=3
SCRAPING_NAVEGADOR_MAXIMO=3
SCRAPING_CACHE_HORAS=6
```

El máximo global admite 2 o 3. Si ambos servicios de navegador están seleccionados, se reserva un cupo por servicio y los restantes se asignan primero a Ecogas dentro de su máximo. Con la configuración anterior: EDEMSA 1 + Ecogas 2; cuando termina uno, el otro puede elevar su máximo dentro de los límites. Si solo se consulta EDEMSA: hasta 2; solo Ecogas: hasta 3. Se mantiene el autoescalado nativo de Crawlee, sin forzar el número real de tareas activas. Los cupos se aplican antes de abrir páginas, sin esperar dentro del temporizador de una consulta. El motor Playwright directo de diagnóstico conserva su cupo inicial por seguridad.

Crawlee ya reutilizaba Chromium. Se fija explícitamente la capacidad de páginas por navegador según el máximo del servicio y se conservan los contextos aislados y el reciclado normal. Se cuentan aperturas de navegador y tiempos agregados de etapas; no se cambian selectores, interpretaciones de deuda, integración externa ni timeouts. La mejora de CPU o velocidad aún no está demostrada.

## Pruebas

```
npm run test:scraping
node --test tests/crawlee-browser.test.js
npm start
```

30 pruebas unitarias aprobadas y sintaxis comprobada. Las tres pruebas de navegador necesitan las dependencias que ya están instaladas en el equipo de producción; no se pudieron ejecutar aquí por ausencia de Crawlee y Playwright. Son locales y no realizan consultas pagas. Si pasan, usar normalmente el panel. Opcionalmente, antes de producción, una sola muestra conjunta de cinco cuentas por servicio (usa consultas reales, con posibles cargos):

```
node scripts/prueba-concurrencia.js todos 2 3 5 3
```

El quinto argumento es el límite global. No se modifican resultados habituales ni caché durante el diagnóstico. Las métricas incluyen `navegador.limite`, `navegador.picoReal` (intentos activos), `navegador.repartos`, `servicios.<servicio>.navegadoresAbiertos` (aperturas durante toda la ejecución) y `servicios.<servicio>.etapas` (muestras, total, máximo y promedio en ms por etapa completada). El máximo de tareas no equivale al número de procesos del sistema operativo. No se promete una reducción de tiempo ni se atribuye el timeout anterior a una causa no confirmada.
