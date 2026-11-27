import { recursoEdemsaPrescindible } from './redRendimiento.js';
const ORIGEN = 'https://oficinavirtual.edemsa.com';
const extensiones = ['png','jpg','jpeg','gif','webp','ico','woff','woff2','ttf','otf','mp4','webm'];
// Solo recursos gráficos y tipográficos en carpetas estáticas propias. Nunca
// añadir CSS, JS, PDF, endpoints de datos o recursos de verificación.
export function patronesEstaticos(origen = ORIGEN) {
  const base = new URL(origen).origin;
  return ['assets','images','fonts'].flatMap(dir => extensiones.map(ext => `${base}/${dir}/*.${ext}`));
}
export function modoBloqueoEdemsa(valor = process.env.SCRAPING_EDEMSA_BLOQUEO) {
  return String(valor ?? '').trim().toLowerCase() === 'nativo' ? 'nativo' : 'route';
}
export async function instalarBloqueoEdemsa(page, red, { modo = modoBloqueoEdemsa(), cargar = () => import('crawlee'), origen = ORIGEN } = {}) {
  if (modo === 'nativo') {
    const { playwrightUtils } = await cargar();
    // API oficial Crawlee: CDP, sin page.route. Crawlee advierte que las
    // reglas son patrones de URL y pueden tener comodines implícitos.
    await playwrightUtils.blockRequests(page, { urlPatterns: patronesEstaticos(origen) });
    red.modo?.('nativo');
    return;
  }
  await page.route('**/*', route => {
    const req = route.request();
    if (recursoEdemsaPrescindible(req)) { red.bloqueo(req); return route.abort(); }
    return route.continue();
  });
  red.modo?.('route');
}
// Solo cantidades y bytes de recursos estáticos del documento actual. Un
// transferSize=0 con encodedBodySize>0 indica reutilización local probable;
// no distingue memoria, disco o Service Worker y no contabiliza documentos.
export function resumirRecursosEstaticos(entries, origen = ORIGEN) {
  const total = {recursos:0, localesProbables:0, bytesTransferidos:0};
  for (const e of entries) {
    let u; try { u = new URL(e.name); } catch { continue; }
    if (u.origin !== origen || !['script','link','css'].includes(e.initiatorType) || !/\.(?:js|mjs|css)$/i.test(u.pathname)) continue;
    if (!Number.isFinite(e.transferSize) || !Number.isFinite(e.encodedBodySize) || e.transferSize<0 || e.encodedBodySize<0) continue;
    total.recursos++;
    total.bytesTransferidos += e.transferSize;
    if (e.transferSize === 0 && e.encodedBodySize > 0) total.localesProbables++;
  }
  return total;
}
export async function medirCacheHttpEdemsa(page, red) {
  // Medición opcional; nunca cambia un resultado confirmado.
  if (!red.cacheHttp) return;
  let timer;
  try {
    const datos = await Promise.race([
      page.evaluate(() => performance.getEntriesByType('resource').map(e => ({name:e.name,initiatorType:e.initiatorType,transferSize:e.transferSize,encodedBodySize:e.encodedBodySize}))),
      new Promise(resolve => {timer=setTimeout(()=>resolve(null),500);}),
    ]);
    if (datos) red.cacheHttp(resumirRecursosEstaticos(datos));
  } catch {} finally {clearTimeout(timer);}
}
