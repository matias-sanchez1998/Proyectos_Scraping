import os from 'node:os';
import { performance } from 'node:perf_hooks';
function cpuSistema() { return os.cpus().reduce((a,c)=>{ a.idle+=c.times.idle; a.total+=Object.values(c.times).reduce((x,y)=>x+y,0); return a; },{idle:0,total:0}); }
export function estadisticaMuestras(valores) {
  if(!valores.length)return {promedio:0,p95:0,pico:0};
  const orden=[...valores].sort((a,b)=>a-b);
  return {promedio:Math.round(valores.reduce((a,b)=>a+b,0)/valores.length),p95:Math.round(orden[Math.ceil(orden.length*.95)-1]),pico:Math.round(orden.at(-1))};
}
export function monitorRecursos() {
  let anterior=cpuSistema(), tiempo=performance.now(), cpu=process.cpuUsage();
  const inicio=tiempo, mb=n=>Math.round(n/1048576), clamp=n=>Math.max(0,Math.min(100,n));
  let muestras=0; const sistema=[],node=[],ramNode=[],ramSistema=[];
  function medir() {
    const actual=cpuSistema(), ahora=performance.now(), uso=process.cpuUsage(cpu), delta=actual.total-anterior.total;
    // Ignora intervalos sub-50 ms para evitar picos artificiales de CPU.
    if(delta>0 && ahora-tiempo>=50) sistema.push(clamp(100*(1-(actual.idle-anterior.idle)/delta)));
    if(ahora-tiempo>=50) node.push(clamp(100*(uso.user+uso.system)/((ahora-tiempo)*1000*Math.max(1,os.cpus().length))));
    ramNode.push(mb(process.memoryUsage().rss)); ramSistema.push(mb(os.totalmem()-os.freemem()));
    anterior=actual; tiempo=ahora; cpu=process.cpuUsage(); muestras++;
  }
  medir(); const timer=setInterval(medir,1000); timer.unref();
  return { cerrar(){clearInterval(timer); medir();const s=estadisticaMuestras(sistema),n=estadisticaMuestras(node),rn=estadisticaMuestras(ramNode),rs=estadisticaMuestras(ramSistema);return {duracionMs:Math.round(performance.now()-inicio),muestras,muestrasCpuSistema:sistema.length,muestrasCpuNode:node.length,picoCpuSistema:s.pico,picoCpuNode:n.pico,promedioCpuSistema:s.promedio,promedioCpuNode:n.promedio,p95CpuSistema:s.p95,p95CpuNode:n.p95,picoRamNodeMB:rn.pico,picoRamSistemaMB:rs.pico,promedioRamNodeMB:rn.promedio,promedioRamSistemaMB:rs.promedio,p95RamSistemaMB:rs.p95,p95RamNodeMB:rn.p95,ramTotalMB:mb(os.totalmem())};} };
}
