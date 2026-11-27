// Herramienta de mantenimiento, fuera del panel. No modifica caché ni Excel de producción.
const [servicio='todos', edemsa='2', ecogas='2', limite='10', global='3'] = process.argv.slice(2);
if (!['todos','edemsa','ecogas'].includes(servicio) || !['1','2','3'].includes(edemsa) || !['1','2','3'].includes(ecogas) || !['5','10','20'].includes(limite) || !['2','3','4','5','6'].includes(global)) {
  console.error('Uso: node scripts/prueba-concurrencia.js <todos|edemsa|ecogas> <concurrencia EDEMSA 1-3> <concurrencia Ecogas 1-3> <5|10|20> [límite global 2-6]');
  process.exit(2);
}
const form = new FormData();
for (const [k,v] of Object.entries({servicio, diagnostico:'1', limite, concurrenciaEdemsa:edemsa, concurrenciaEcogas:ecogas, limiteNavegador:global, motorEdemsa:'crawlee', motorEcogas:'crawlee'})) form.set(k,v);
console.log(`Prueba en vivo: ${servicio}; EDEMSA máximo ${edemsa}; Ecogas máximo ${ecogas}; ${limite} cuentas por servicio; navegador máximo global ${global}.`);
if (servicio !== 'edemsa') console.log('Ecogas utiliza su integración habitual de consultas externas; pueden generarse cargos.');
console.log('No se reemplazarán los reportes, la caché ni la última reconsulta de producción.');
try {
  const res = await fetch('http://127.0.0.1:3000/api/consultar', {method:'POST',body:form,signal:AbortSignal.timeout(2*60*60*1000)});
  const d=await res.json();
  if (d.servicios) {
    console.table(Object.entries(d.servicios).map(([servicio,s])=>({servicio,segundos:(s.duracionMs/1000).toFixed(1),correctas:s.exitosas,fallidas:s.fallidas,invalidas:s.invalidas,otras:s.noCorresponde,revision:s.revision,intentos:s.intentos,reintentos:s.reintentos,maxReal:s.picoConcurrencia??'—'})));
    console.log(JSON.stringify({servicios:d.servicios,recursos:d.recursos,navegador:d.navegador,concurrencias:d.concurrencias,cancelado:d.cancelado,carpetaDiagnostico:d.carpetaDiagnostico},null,2));
  }
  console.log(d.mensaje);
  if (!res.ok || !d.exito || d.cancelado || Object.values(d.servicios||{}).some(s=>s.estado==='error'||s.fallidas||s.revision)) process.exitCode=1;
} catch(e) {console.error('No se pudo completar la petición. Verificá que npm start esté en ejecución; si se interrumpió el cliente, comprobá el servidor antes de repetir.',e.message);process.exitCode=1;}
