import { errorPermanente } from './estadosConsulta.js';
import { capturarFallo, comprobarCancelacion } from './diagnostico.js';
// Motor directo: mismo extractor que Crawlee, sin cola ni autoescalado.
export async function consultarConPlaywright({servicio, cuentas, concurrencia, reintentos, timeoutMs, consultar, terminar, opciones = {}}) {
  comprobarCancelacion(opciones.signal);
  if (!cuentas.length) return;
  concurrencia = opciones.coordinadorNavegador?.cupo(servicio,concurrencia) ?? concurrencia;
  const {chromium} = await import('playwright');
  const browser = await chromium.launch({headless:true});
  if(opciones.navegadoresAbiertos) opciones.navegadoresAbiertos[servicio]=(opciones.navegadoresAbiertos[servicio]||0)+1;
  let indice=0, activos=0;
  async function worker() {
    while (!opciones.signal?.aborted && indice < cuentas.length) {
      const cuenta = cuentas[indice++];
      for (let i=0; i<=reintentos; i++) {
        comprobarCancelacion(opciones.signal);
        if(i>0 && opciones.reintentos) opciones.reintentos[servicio]=(opciones.reintentos[servicio]||0)+1;
        const contexto = await browser.newContext();
        let timer;
        const inicio=Date.now();
        const liberar = opciones.coordinadorNavegador?.comenzarIntento();
        activos++; if(opciones.picosConcurrencia) opciones.picosConcurrencia[servicio]=Math.max(opciones.picosConcurrencia[servicio]||0,activos);
        opciones.intentos && (opciones.intentos[servicio] = (opciones.intentos[servicio] || 0) + 1);
        try {
          const page = await contexto.newPage();
          try {
            const dato = await Promise.race([consultar(page,cuenta,opciones),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('Tiempo máximo agotado')),timeoutMs);})]);
            comprobarCancelacion(opciones.signal);
            terminar(cuenta,dato,null); break;
          } catch(error) {
            comprobarCancelacion(opciones.signal);
            await capturarFallo(page,servicio,opciones,error);
            if (i===reintentos || errorPermanente(error)) { terminar(cuenta,null,error); break; }
          }
        } finally { clearTimeout(timer); try {await contexto.close();} finally {activos--; liberar?.();} console.log(`[${servicio}/playwright] intento: ${Date.now()-inicio} ms`); }
      }
    }
  }
  try {
    const resultados=await Promise.allSettled(Array.from({length:Math.min(concurrencia,cuentas.length)},worker));
    comprobarCancelacion(opciones.signal);
    for(const r of resultados) if(r.status==='rejected') throw r.reason;
  } finally { await browser.close(); }
}
