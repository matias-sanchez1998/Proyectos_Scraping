# Segunda actualización — diagnóstico y comparación de motores

Aplicar sobre la primera actualización Crawlee + paralelo. Cerrar el servidor, respaldar el proyecto y extraer el ZIP en su raíz. No incluye datos, contratos, caché, credenciales ni package.json: usa las dependencias ya instaladas.

## Pruebas locales

```powershell
npm run test:scraping
node --test tests/crawlee-browser.test.js
npm start
```

El primer comando debe ejecutar 9 pruebas; el segundo, 2 pruebas locales de navegador. No contactan a prestadoras. En el entorno de preparación se ejecutaron las 9 pruebas unitarias y se verificó sintaxis JS; las 2 pruebas de navegador actualizadas requieren tu instalación de npm y Chromium.

## Comparación

1. Abrir http://localhost:3000 y entrar a Lanzar Consulta.
2. Elegir EJECUTAR TODOS, activar Modo diagnóstico (activado por defecto), máximo 5 cuentas distintas por servicio. Elegir ambos motores Crawlee.
3. Ejecutar, guardar el registro de consola y la carpeta de resultados de diagnóstico indicada en pantalla.
4. Repetir con Playwright directo en EDEMSA y Ecogas, mismo maestro y límite. Para ahorrar consultas de pago, se puede empezar comparando solamente EDEMSA y luego Ecogas individualmente.
5. Comparar duración, errores y montos por cuenta. Las consultas se realizan en vivo, sin usar caché de producción. Cada prueba elige las primeras cuentas distintas no vacías; si una es inválida puede contabilizarse en la muestra sin consultar. Conserva todas las filas compartidas por esas cuentas. Los motores de navegador comparten el mismo extractor; Playwright directo no es una copia literal del scraper anterior a Crawlee.

Los Excel de prueba quedan en `resultados/diagnosticos/<id>/<servicio>/`, junto con capturas y mensajes de errores del navegador. Contienen datos potencialmente privados: no publicar en GitHub ni compartir sin ocultar datos de clientes. Las capturas pueden fallar si se cerró el navegador. Los tiempos en consola son por intento y acumulados por etapa; el panel muestra duración total por prestadora. No se mide automáticamente la RAM ni CPU en esta versión.

## Cancelación y producción

Usar el botón Cancelar consulta, no Ctrl+C. Se dejan de iniciar consultas nuevas; se espera el cierre de las operaciones ya iniciadas, que pueden tardar. Una solicitud externa ya enviada puede generar un cargo aunque se cancele. No se publica un Excel ni una caché parcial de una prestadora cancelada; los servicios que habían terminado antes de cancelar conservan sus resultados. Los Excel se escriben primero a un temporal. La caché se publica al terminar cada servicio en producción. Las ejecuciones de diagnóstico nunca actualizan los Excel habituales ni la caché de producción. Para una ejecución normal, desactivar el modo diagnóstico. Los errores de cuenta se registran como errores, no como deuda cero en los motores de navegador. Se conserva el comportamiento de cálculo original y los límites de concurrencia; no se ha confirmado todavía cómo responde Ecogas cuando no hay tabla. No se incrementaron reintentos de Ecogas. El motivo de las fallas reales requiere examinar las capturas y contrastar con el portal.
