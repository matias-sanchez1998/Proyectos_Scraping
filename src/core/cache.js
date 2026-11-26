import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

// Una ruta estable para scrapers y API, incluso al iniciar desde otra carpeta.
const CARPETA_CACHE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../cache');
export function rutaCache(servicio) {
  if (!['aysam', 'edemsa', 'ecogas', 'guaymallen'].includes(servicio)) throw new Error('Servicio de caché no válido.');
  return path.join(CARPETA_CACHE, `cache-${servicio}.json`);
}
export function cargarCache(servicio) {
  fs.mkdirSync(CARPETA_CACHE, { recursive: true });
  const archivo = rutaCache(servicio);
  if (!fs.existsSync(archivo)) return {};
  try { const datos = JSON.parse(fs.readFileSync(archivo, 'utf8')); if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new Error('Formato no válido'); return datos; }
  catch { console.warn(`[!] No se pudo leer la caché de ${servicio}.`); return {}; }
}
export function guardarEnCache(servicio, cache) {
  fs.mkdirSync(CARPETA_CACHE, { recursive: true });
  const archivo = rutaCache(servicio), temporal = archivo + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temporal, JSON.stringify(cache, null, 2), 'utf8');
    fs.renameSync(temporal, archivo);
  } finally { if (fs.existsSync(temporal)) fs.unlinkSync(temporal); }
}
