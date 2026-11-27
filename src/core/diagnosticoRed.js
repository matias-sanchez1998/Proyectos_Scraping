import fs from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {rutaDiagnostico} from './diagnostico.js';
// No se guardan URLs, parámetros, headers, textos de consola, cuerpos ni identificadores.
export function observarRedEdemsa(page,opciones={}) {
  if(!opciones.diagnostico) return async()=>{};
  const inicio=Date.now(), eventos=[], comienzos=new WeakMap();
  let omitidos=0;
  const agregar=e=>{if(eventos.length<300) eventos.push({ms:Date.now()-inicio,...e}); else omitidos++;};
  const propio=req=>{try{return /(^|\.)edemsa\.com(?:\.ar)?$/i.test(new URL(req.url()).hostname);}catch{return false;}};
  const datos=req=>({metodo:['GET','POST','PUT','DELETE','PATCH','OPTIONS','HEAD'].includes(req.method())?req.method():'otro',recurso:req.resourceType()});
  const req=r=>{if(propio(r)) comienzos.set(r,Date.now());};
  const respuesta=r=>{const q=r.request();if(propio(q))agregar({tipo:'http',...datos(q),status:r.status(),duracionMs:comienzos.has(q)?Date.now()-comienzos.get(q):null});};
  const fallo=q=>{if(propio(q)){const codigo=q.failure()?.errorText||''; agregar({tipo:'red',...datos(q),codigo:/^net::ERR_[A-Z_]+$/.test(codigo)?codigo:'otro'});}};
  const error=e=>agregar({tipo:'javascript',clase:['TypeError','ReferenceError','SyntaxError','RangeError','Error'].includes(e.name)?e.name:'otro'});
  const consola=m=>{if(m.type()==='error')agregar({tipo:'consola_error'});};
  const handlers={request:req,response:respuesta,requestfailed:fallo,pageerror:error,console:consola};
  for(const [n,f] of Object.entries(handlers)) page.on(n,f);
  return async()=>{for(const [n,f] of Object.entries(handlers))page.off(n,f);await escribirDiagnostico(opciones,'edemsa','red',{eventos,omitidos});};
}
// Esquema acotado: solo nombres de campos conocidos, tipos y cantidades, nunca valores personales.
const campos=new Set(['code','data','deuda','facturas','datosCuenta','error_message','numCuenta','success','error','message','importe','importeHistorico','recargo','periodo','numberCuota','numero','fechaVencimiento','vencida','estado','descripcion','titular','dirServicio','montoProxFactura','fVencProxFactura','tienePlanPago','total','saldo','cantidad','cantidadFacturas']);
export function esquemaRespuesta(v,prof=0) {
  if(v===null) return 'null';
  if(Array.isArray(v))return {tipo:'array',cantidad:v.length,muestra:prof<4&&v.length?esquemaRespuesta(v[0],prof+1):undefined};
  if(typeof v!=='object')return typeof v;
  if(prof>=4)return {tipo:'objeto'};
  const entradas=Object.entries(v), conocidos=entradas.filter(([k])=>campos.has(k));
  return {tipo:'objeto',campos:Object.fromEntries(conocidos.map(([k,x])=>[k,esquemaRespuesta(x,prof+1)])),otrosCampos:entradas.length-conocidos.length};
}
export async function escribirDiagnostico(opciones,servicio,tipo,dato) {
  if(!opciones.diagnostico)return;
  try{const carpeta=rutaDiagnostico(opciones,servicio);await fs.mkdir(carpeta,{recursive:true});await fs.writeFile(path.join(carpeta,`${tipo}-${randomUUID()}.json`),JSON.stringify(dato,null,2));}
  catch(e){console.warn(`[${servicio}] No se pudo escribir el diagnóstico de ${tipo}.`);}
}
