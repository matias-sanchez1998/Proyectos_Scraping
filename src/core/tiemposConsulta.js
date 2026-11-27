// Métricas agregadas de etapas; no se guardan cuentas, URLs ni datos personales.
export function registrarEtapa(opciones, servicio, etapa, ms) {
  if (!opciones.tiemposEtapas || !Number.isFinite(ms) || ms<0) return;
  const servicioDatos = opciones.tiemposEtapas[servicio] ??= {};
  const a = servicioDatos[etapa] ??= {muestras:0,totalMs:0,maxMs:0};
  a.muestras++; a.totalMs+=ms; a.maxMs=Math.max(a.maxMs,ms);
}
export function medirEtapas(opciones, servicio) {
  const inicio = Date.now(); let anterior=inicio;
  return nombre=>{const ahora=Date.now(); registrarEtapa(opciones,servicio,nombre,ahora-anterior); anterior=ahora;
    if(opciones.diagnostico) console.log(`[${servicio}] ${nombre}: ${ahora-inicio} ms acumulados`);};
}
export function resumirEtapas(datos={}) {
  return Object.fromEntries(Object.entries(datos).map(([k,v])=>[k,{...v,promedioMs:Math.round(v.totalMs/v.muestras)}]));
}
