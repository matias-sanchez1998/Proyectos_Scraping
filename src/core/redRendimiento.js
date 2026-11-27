// Métricas de red de primera parte, agregadas y sin URL, cookies ni contenido.
// No se modifican solicitudes de autenticación, verificación ni API.
const tipos = new Set(['document','stylesheet','image','media','font','script','texttrack','xhr','fetch','eventsource','websocket','manifest','other']);
const dominios = { edemsa: /(^|\.)edemsa\.com(?:\.ar)?$/i, ecogas: /(^|\.)ecogas\.com\.ar$/i };
function tipoSeguro(req) { const t=req.resourceType(); return tipos.has(t)?t:'other'; }
function propio(req, servicio) { try { return dominios[servicio]?.test(new URL(req.url()).hostname) ?? false; } catch { return false; } }
export function recursoEdemsaPrescindible(req) {
  const tipo=tipoSeguro(req);
  // Mismos tipos que la versión probada, más el manifiesto PWA de primera parte.
  return ['image','font','media'].includes(tipo) || (tipo==='manifest' && propio(req,'edemsa'));
}
export function observarRendimientoRed(page, servicio, opciones={}) {
  if (!opciones.redRendimiento) return { cerrar(){}, bloqueo(){} };
  const agregado=opciones.redRendimiento[servicio] ??= {porTipo:{}, http:{}, bloqueados:0};
  let modoBloqueo;
  const inicio=new WeakMap(), respondidas=new WeakSet(), bloqueadas=new WeakSet();
  const grupo=req=>agregado.porTipo[tipoSeguro(req)] ??= {solicitudes:0,respuestas:0,completadas:0,fallidas:0,bloqueadas:0,msHastaHeaders:0,maxMsHastaHeaders:0,msHastaFin:0,maxMsHastaFin:0};
  const req=r=>{if(propio(r,servicio)){inicio.set(r,Date.now());grupo(r).solicitudes++;}};
  const respuesta=r=>{const q=r.request();if(!inicio.has(q)||respondidas.has(q))return; respondidas.add(q);const g=grupo(q),ms=Date.now()-inicio.get(q);g.respuestas++;g.msHastaHeaders+=ms;g.maxMsHastaHeaders=Math.max(g.maxMsHastaHeaders,ms);const estado=String(r.status());if(/^\d{3}$/.test(estado))agregado.http[estado]=(agregado.http[estado]||0)+1;};
  const fin=q=>{if(!inicio.has(q))return;const g=grupo(q),ms=Date.now()-inicio.get(q);g.completadas++;g.msHastaFin+=ms;g.maxMsHastaFin=Math.max(g.maxMsHastaFin,ms);inicio.delete(q);};
  const fallo=q=>{if(!inicio.has(q))return;if(!bloqueadas.has(q)){
    if(modoBloqueo==='nativo' && recursoEdemsaPrescindible(q) && q.failure?.()?.errorText==='net::ERR_BLOCKED_BY_CLIENT'){
      grupo(q).bloqueadas++;agregado.bloqueados++;
    }else grupo(q).fallidas++;
  }inicio.delete(q);};
  const handlers={request:req,response:respuesta,requestfinished:fin,requestfailed:fallo};
  for(const [n,f] of Object.entries(handlers))page.on(n,f);
  return {modo(m){modoBloqueo=m;const modos=agregado.modosBloqueo??={};modos[m]=(modos[m]||0)+1;},cacheHttp(d){const c=agregado.cacheHttp??={muestras:0,recursos:0,localesProbables:0,bytesTransferidos:0};c.muestras++;for(const k of ['recursos','localesProbables','bytesTransferidos'])c[k]+=d[k];},bloqueo(q){if(!propio(q,servicio)||bloqueadas.has(q))return;bloqueadas.add(q);grupo(q).bloqueadas++;agregado.bloqueados++;},cerrar(){for(const [n,f] of Object.entries(handlers))page.off(n,f);}};
}
export function resumirRed(datos) {
  if(!datos)return {bloqueados:0,http:{},porTipo:{}};
  return {...datos,porTipo:Object.fromEntries(Object.entries(datos.porTipo).map(([tipo,g])=>[tipo,{...g,promedioMsHastaHeaders:g.respuestas?Math.round(g.msHastaHeaders/g.respuestas):null,promedioMsHastaFin:g.completadas?Math.round(g.msHastaFin/g.completadas):null}]))};
}
