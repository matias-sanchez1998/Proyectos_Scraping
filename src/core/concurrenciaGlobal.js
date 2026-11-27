// Reserva de cupos antes de iniciar los crawlers. No se ponen semáforos
// dentro del requestHandler: la espera no consume su timeout ni abre páginas.
export function crearCoordinadorNavegador(servicios, maximos = {}, limite = 3) {
  if (!Number.isInteger(limite) || limite < 2 || limite > 6) throw new Error('Límite global inválido (2–6).');
  const activos = new Set(['edemsa','ecogas'].filter(s => servicios.includes(s)));
  const topes = Object.fromEntries([...activos].map(s => [s, maximos[s] ?? (s==='edemsa'?1:2)]));
  for (const v of Object.values(topes)) if (!Number.isInteger(v)||v<1||v>3) throw new Error('Concurrencia de navegador inválida.');
  const historial = [], oyentes = new Map();
  let cupos = {}, enCurso = 0, pico = 0;
  function distribuir() {
    const nuevos = Object.fromEntries([...activos].map(s=>[s,1]));
    let libres = limite - activos.size;
    // Reparto equilibrado; Ecogas recibe el cupo impar si ambas tienen margen.
    while (libres > 0) {
      let asignados = 0;
      for (const s of ['ecogas','edemsa']) if (libres > 0 && activos.has(s) && nuevos[s] < topes[s]) {
        nuevos[s]++; libres--; asignados++;
      }
      if (!asignados) break;
    }
    cupos=nuevos;
    historial.push({ms:Date.now()-inicio,cupos:{...cupos}});
    for (const [s,fn] of oyentes) if (activos.has(s)) fn(cupos[s]);
  }
  const inicio = Date.now(); distribuir();
  return {
    cupo(s, alternativo) { return cupos[s] ?? alternativo; },
    suscribir(s, fn) { if (!activos.has(s)) return ()=>{}; oyentes.set(s,fn); fn(cupos[s]); return ()=>oyentes.delete(s); },
    terminar(s) { if (!activos.delete(s)) return; oyentes.delete(s); distribuir(); },
    comenzarIntento() { enCurso++; pico=Math.max(pico,enCurso); let finalizado=false; return ()=>{if(!finalizado){finalizado=true;enCurso--;}}; },
    resumen() { return {limite,picoReal:pico,repartos:historial.map(r=>({ms:r.ms,cupos:{...r.cupos}}))}; },
  };
}

// El usuario fija los cupos; la carga del sistema no modifica el objetivo.
export function concurrenciaFija(cupo) {
  return { minConcurrency: cupo, maxConcurrency: cupo, autoscaledPoolOptions: { desiredConcurrency: cupo } };
}
export function aplicarCupoCrawler(crawler, cupo) {
  const pool = crawler.autoscaledPool;
  if (!pool) return false;
  // Mantener min <= max durante el cambio. Normalmente solo se amplía.
  if (cupo < pool.minConcurrency) pool.minConcurrency = cupo;
  if (pool.maxConcurrency !== cupo) pool.maxConcurrency = cupo;
  if (pool.minConcurrency !== cupo) pool.minConcurrency = cupo;
  if (pool.desiredConcurrency !== cupo) pool.desiredConcurrency = cupo;
  return true;
}
