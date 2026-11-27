import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SERVICIOS } from './configuracionConsulta.js';
export function leerUltimaConsulta(archivo,huella) {
  try {
    const d=JSON.parse(fs.readFileSync(archivo,'utf8'));
    if(!/^[a-f0-9]{64}$/.test(huella||'')||d.version!==1||d.huella!==huella||typeof d.diagnostico!=='boolean'||![0,5,10,20].includes(d.limite)||!d.motores||!['crawlee','playwright'].includes(d.motores.edemsa)||!['crawlee','playwright'].includes(d.motores.ecogas)||!d.registros||typeof d.registros!=='object') return null;
    const entradas=Object.entries(d.registros);
    if(!entradas.length||entradas.some(([s,r])=>!SERVICIOS.includes(s)||!Array.isArray(r?.filas)||!r.filas.every(f=>f&&typeof f==='object'&&!Array.isArray(f))||!Number.isInteger(r?.estadisticas?.fallidas)||r.estadisticas.fallidas<0)) return null;
    return d;
  } catch { return null; }
}
export function guardarUltimaConsulta(archivo,dato) {
  fs.mkdirSync(path.dirname(archivo),{recursive:true});
  const temporal=archivo+'.'+randomUUID()+'.tmp';
  try { fs.writeFileSync(temporal,JSON.stringify({...dato,version:1}),{mode:0o600}); fs.renameSync(temporal,archivo); }
  finally {fs.rmSync(temporal,{force:true});}
}
export function borrarUltimaConsulta(archivo) { fs.rmSync(archivo,{force:true}); }
export function contarReconsultables(dato) {return Object.values(dato?.registros??{}).reduce((n,r)=>n+r.estadisticas.fallidas,0);}
