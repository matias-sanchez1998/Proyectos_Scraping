// Límites conservadores: no se incrementa la concurrencia por defecto.
export const SERVICIOS = ['aysam','guaymallen','edemsa','ecogas'];
export function configuracionConsulta(body={}) {
  const entero=(v,def,min,max,nombre)=>{
    if(v===undefined || v==='') return def;
    const n=Number(v); if(!Number.isInteger(n)||n<min||n>max) throw new Error(`${nombre} fuera de rango (${min}–${max}).`); return n;
  };
  return { concurrencias:{edemsa:entero(body.concurrenciaEdemsa,1,1,3,'Concurrencia EDEMSA'),ecogas:entero(body.concurrenciaEcogas,2,1,3,'Concurrencia Ecogas')},
    limiteNavegador:entero(body.limiteNavegador,3,2,6,'Límite global de navegador'),
    cacheVigencia:'ilimitada', forzarActualizacion:body.forzarActualizacion==='1' };
}
// Los resultados válidos no caducan. Cada scraper conserva sus validaciones
// de estado, importe y versión; diagnóstico y actualizaciones consultan en vivo.
export function cacheVigentePara(registro, opciones={}, ahora=Date.now()) {
  if(opciones.diagnostico||opciones.previos||opciones.forzarActualizacion) return false;
  if(typeof registro?.fecha !== 'string' || !registro.fecha.trim()) return false;
  const fecha=new Date(registro.fecha).getTime();
  return Number.isFinite(fecha) && fecha<=ahora;
}
export function otraPrestadora(valor, servicio) {
  const t=String(valor??'').normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
  return servicio==='aysam' ? /\bcorral\s*coop\b/.test(t) : servicio==='edemsa' ? /\bcoop\.?\s+g\.?\s*c\.?\b/.test(t) : false;
}

// La interfaz de producción no puede cambiar motores ni límites técnicos.
export function parametrosProduccion(body={}, env=process.env) {
  return {concurrenciaEdemsa:env.SCRAPING_EDEMSA_CONCURRENCIA, concurrenciaEcogas:env.SCRAPING_ECOGAS_CONCURRENCIA ?? '3',
    limiteNavegador:env.SCRAPING_NAVEGADOR_MAXIMO,
    forzarActualizacion:body.forzarActualizacion==='1'?'1':'0'};
}
export function esConexionLocal(direccion) {
  return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(direccion);
}
