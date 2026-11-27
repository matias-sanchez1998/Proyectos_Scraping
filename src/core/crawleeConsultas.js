import { aplicarCupoCrawler, concurrenciaFija } from './concurrenciaGlobal.js';
import { errorPermanente } from './estadosConsulta.js';
import { capturarFallo, comprobarCancelacion } from './diagnostico.js';
import { randomUUID } from 'node:crypto';

// No escribimos las cuentas en la cola persistente de Crawlee; la caché del
// proyecto sigue siendo la fuente de resultados. Una cola distinta por ejecución.
export async function consultarConCrawlee({ servicio, cuentas, url, concurrencia, reintentos, timeoutMs, consultar, terminar, opciones = {} }) {
  comprobarCancelacion(opciones.signal);
  if (!cuentas.length) return;
  const { PlaywrightCrawler, Configuration, RequestQueue } = await import('crawlee');
  const { chromium } = await import('playwright');
  const config = new Configuration({ persistStorage: false, purgeOnStart: false });
  const cola = await RequestQueue.open(`${servicio}-${randomUUID()}`, { config });
  const completadas = new Set();
  const permanentes = new Map();
  let activos = 0;
  const coordinador = opciones.coordinadorNavegador;
  let cupo = coordinador?.cupo(servicio, concurrencia) ?? concurrencia;
  function finalizar(cuenta, dato, error) {
    if (completadas.has(cuenta)) return;
    terminar(cuenta, dato, error);
    completadas.add(cuenta);
  }
  try {
    const crawler = new PlaywrightCrawler({
      requestQueue: cola,
      ...concurrenciaFija(cupo),
      // Un mismo navegador puede alojar varios contextos aislados. No forzar
      // su reapertura por cuenta; mantener el reciclado normal de Crawlee.
      browserPoolOptions: { maxOpenPagesPerBrowser: concurrencia, postLaunchHooks: [async () => {
        if(opciones.navegadoresAbiertos) opciones.navegadoresAbiertos[servicio]=(opciones.navegadoresAbiertos[servicio]||0)+1;
      }] },
      maxRequestRetries: reintentos,
      useSessionPool: false,
      // El flujo original abre una sesión de navegador independiente por cuenta.
      launchContext: { launcher: chromium, launchOptions: { headless: true }, useIncognitoPages: true },
      requestHandlerTimeoutSecs: Math.ceil(timeoutMs / 1000) + 15,
      async requestHandler({ page, request }) {
        const cuenta = request.userData.cuenta;
        if (request.retryCount > 0 && opciones.reintentos) opciones.reintentos[servicio]=(opciones.reintentos[servicio]||0)+1;
        if (opciones.signal?.aborted) { request.noRetry = true; return; }
        let timer;
        activos++;
        const liberar = coordinador?.comenzarIntento();
        if (opciones.picosConcurrencia) opciones.picosConcurrencia[servicio] = Math.max(opciones.picosConcurrencia[servicio] || 0, activos);
        const inicio = Date.now();
        opciones.intentos && (opciones.intentos[servicio] = (opciones.intentos[servicio] || 0) + 1);
        try {
          // La función de consulta conserva su navegación y selectores originales.
          const dato = await Promise.race([
            consultar(page, cuenta, opciones),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`Tiempo máximo agotado (${timeoutMs / 1000} s)`)), timeoutMs); }),
          ]);
          comprobarCancelacion(opciones.signal);
          finalizar(cuenta, dato, null);
        } catch (error) {
          if (opciones.signal?.aborted || errorPermanente(error)) request.noRetry = true;
          if (errorPermanente(error)) permanentes.set(cuenta,error);
          await capturarFallo(page, servicio, opciones, error);
          throw error;
        } finally {
          activos--; liberar?.();
          clearTimeout(timer);
          console.log(`[${servicio}/crawlee] intento: ${Date.now()-inicio} ms`);
        }
      },
      async failedRequestHandler({ request }, error) {
        if (opciones.signal?.aborted) return;
        finalizar(request.userData.cuenta, null, permanentes.get(request.userData.cuenta) || error || new Error(request.errorMessages?.at(-1) || 'Consulta fallida'));
      },
    }, config);
    const actualizar = () => aplicarCupoCrawler(crawler,cupo);
    const desuscribir = coordinador?.suscribir(servicio, n=>{cupo=n; actualizar();});
    // El pool se inicializa dentro de run(); reintentar la aplicación si aún no existe.
    const reloj = coordinador ? setInterval(actualizar,500) : null;
    const detener = () => { if (crawler.running) crawler.stop("Cancelado por el usuario"); };
    opciones.signal?.addEventListener("abort", detener, {once:true});
    try {
      comprobarCancelacion(opciones.signal);
      await crawler.run(cuentas.map((cuenta, i) => ({
      url, uniqueKey: `${servicio}-${i}`, userData: { cuenta }, skipNavigation: true,
    })));
    } finally { clearInterval(reloj); desuscribir?.(); opciones.signal?.removeEventListener("abort", detener); }
    comprobarCancelacion(opciones.signal);
    // Una cuenta sin resultado nunca debe interpretarse como saldo cero.
    if (cuentas.some(cuenta => !completadas.has(cuenta))) throw new Error("Ejecución incompleta: no se publicará el reporte.");
  } finally {
    await cola.drop().catch(() => {});
  }
}

// Una misma cuenta puede pertenecer a varias filas del maestro. Consultar una vez,
// conservar todas las filas y contabilizar progreso por fila, no por navegador.
export async function procesarFilasCrawlee({ clientes, extraerCuenta, desdeCache, construirFila, consultar, alTerminar, progreso = () => {}, validarCuenta = () => null, ejecutar = consultarConCrawlee, ...opciones }) {
  const filas = new Array(clientes.length).fill(null);
  const grupos = new Map();
  let actual = 0, errores = 0;
  const publicar = () => progreso(actual, clientes.length, errores);
  publicar();
  function resolverFilas(indices, cuenta, dato, error, origen) {
    for (const i of indices) {
      filas[i] = construirFila(clientes[i], cuenta, dato, error, origen);
      actual++;
      if (error && !error.message?.startsWith("NO CORRESPONDE:")) errores++;
    }
    publicar();
  }
  for (const [i, cliente] of clientes.entries()) {
    const cuenta = extraerCuenta(cliente);
    if (!cuenta) { actual++; continue; }
    if (!grupos.has(cuenta)) grupos.set(cuenta, []);
    grupos.get(cuenta).push(i);
  }
  const pendientes = [];
  for (const [cuenta, indices] of grupos) {
    const invalida = validarCuenta(cuenta);
    if (invalida) { const error = new Error(invalida); alTerminar(cuenta, null, error); resolverFilas(indices, cuenta, null, error, "ERROR"); continue; }
    const dato = desdeCache(cuenta);
    if (dato) resolverFilas(indices, cuenta, dato, null, 'CACHE');
    else pendientes.push(cuenta);
  }
  publicar();
  await ejecutar({ ...opciones, cuentas: pendientes, consultar, terminar(cuenta, dato, error) {
    comprobarCancelacion(opciones.opciones?.signal);
    alTerminar(cuenta, dato, error);
    resolverFilas(grupos.get(cuenta), cuenta, dato, error, error ? 'ERROR' : 'EN VIVO');
  } });
  comprobarCancelacion(opciones.opciones?.signal);
  if (actual !== clientes.length) throw new Error("Ejecución incompleta.");
  return filas.filter(Boolean);
}
