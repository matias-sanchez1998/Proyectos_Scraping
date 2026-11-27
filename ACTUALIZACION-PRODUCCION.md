# Actualización de producción y pruebas de concurrencia (sobre V4.1)

## Instalar

Detener el servidor, hacer copia de seguridad y extraer los archivos en `C:\Proyectos_Scraping`, reemplazando los correspondientes. No contiene datos, archivos de caché, Excel maestro ni credenciales. No requiere dependencias nuevas.

```
npm run test:scraping
node --test tests/crawlee-browser.test.js
npm start
```

Recargar el navegador con Ctrl+F5. El panel ya no muestra las opciones técnicas: consulta todas las cuentas del maestro correspondientes al servicio seleccionado, reutiliza caché válida de seis horas salvo que se solicite actualizar en vivo, muestra el avance, permite cancelar y reconsultar errores recuperables. Los resultados de producción se conservan en las rutas habituales.

Los máximos de producción predeterminados son EDEMSA 1 y Ecogas 2, con Crawlee. AYSAM y Guaymallén se consultan con Axios, una cuenta por servicio. Las cuatro prestadoras siguen en paralelo. Crawlee conserva su ajuste automático y no garantiza alcanzar el máximo configurado. No se modifican los extractores ni la integración de Ecogas.

## Pruebas de rendimiento (solo desde el equipo servidor)

Con el servidor abierto, usar otra consola de PowerShell en la carpeta del proyecto. No ejecutar pruebas durante el uso de los usuarios; el servidor permite una sola ejecución global.

```
node scripts/prueba-concurrencia.js edemsa 1 2 10
node scripts/prueba-concurrencia.js edemsa 2 2 10
```

Ejecutar una después de la otra. Si la segunda mejora tiempo sin fallos y la carga lo permite, comparar con 3 de forma opcional:

```
node scripts/prueba-concurrencia.js edemsa 3 2 10
```

Para medir los cuatro servicios juntos con dos máximas por navegador:

```
node scripts/prueba-concurrencia.js todos 2 2 10
```

La prueba de Ecogas con máximo 3 queda como opción posterior, no es necesario ejecutarla de inmediato. Puede implicar más consultas con costo y mayor carga. Para una comparación controlada con 2, usar las mismas cuentas y condiciones.

```
node scripts/prueba-concurrencia.js ecogas 1 2 10
node scripts/prueba-concurrencia.js ecogas 1 3 10
```

Los argumentos son servicio, máximo EDEMSA, máximo Ecogas, tamaño de muestra (5, 10 o 20). La muestra es de cuentas distintas según el orden del maestro; incluye cuentas inválidas u otras prestadoras que no generan consultas reales. La prueba es en vivo y no modifica la caché, los reportes de producción ni el último registro de reconsulta de producción. Los diagnósticos permanecen en `resultados/diagnosticos/<id>/`. El campo `picoConcurrencia` representa el máximo de handlers de Crawlee simultáneos observado, no la cantidad de procesos de Chromium. Un valor 0 indica que no se ejecutaron handlers. Si se cancela la consola cliente, la ejecución del servidor puede continuar: usar el control de cancelación del servidor o comprobar que haya terminado antes de reintentar.

## Adoptar una configuración comprobada en producción

Solo si las pruebas lo justifican, detener el servidor y establecer valores en `.env` (sin duplicar líneas):

```
SCRAPING_EDEMSA_CONCURRENCIA=2
SCRAPING_ECOGAS_CONCURRENCIA=2
SCRAPING_CACHE_HORAS=6
```

Reiniciar el servidor. Los límites permitidos son 1 a 3 para cada navegador y 0 a 168 horas para caché. Para restaurar la configuración comprobada, usar 1 y 2. La ejecución de pruebas no cambia la configuración de producción.

## Limitaciones

Se verificaron las pruebas unitarias y sintaxis local. Falta probar Chromium, el panel en el navegador y consultas en vivo desde la computadora del usuario. Una muestra pequeña no garantiza el comportamiento del listado completo. El servidor existente escucha en red local sin autenticación general: utilizar únicamente en una LAN de confianza, no exponer el puerto 3000 a Internet. Los diagnósticos pueden contener capturas con información privada, revisar antes de compartir.
