import { configuracionConsulta } from './configuracionConsulta.js';
import { combinarReconsulta, resumenFilas } from './reconsulta.js';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import { renameSync } from 'node:fs';

export function seleccionarMuestra(clientes, extraer, limite) {
  if (!limite) return clientes;
  const elegidas = new Set();
  return clientes.filter(cliente => {
    const cuenta = String(extraer(cliente) ?? '').trim();
    if (!cuenta || /^-+$/.test(cuenta)) return false;
    if (elegidas.has(cuenta)) return true;
    if (elegidas.size >= limite) return false;
    elegidas.add(cuenta); return true;
  });
}
export function opcionesConsulta(body = {}) {
  const diagnostico = body.diagnostico === '1';
  const limite = diagnostico ? Number(body.limite || 5) : 0;
  if (diagnostico && ![5,10,20].includes(limite)) throw new Error('Límite de diagnóstico inválido.');
  const motores = {edemsa: body.motorEdemsa || 'crawlee', ecogas: body.motorEcogas || 'crawlee'};
  if (Object.values(motores).some(m => !['crawlee','playwright'].includes(m))) throw new Error('Motor inválido.');
  return { ...configuracionConsulta(body), diagnostico, limite, motores, id: randomUUID(), capturas: diagnostico || body.capturas === '1' };
}
export function comprobarCancelacion(signal) { signal?.throwIfAborted(); }
export function rutaDiagnostico(opciones, servicio) {
  return path.join(process.cwd(), 'resultados', 'diagnosticos', opciones.id || 'local', servicio);
}
export async function guardarReporte(datos, ruta, opciones, servicio, guardar, extraer) {
  if (extraer) datos = combinarReconsulta(datos, extraer, opciones.previos?.[servicio], servicio);
  comprobarCancelacion(opciones.signal);
  const salida = opciones.diagnostico ? path.join(rutaDiagnostico(opciones, servicio), path.basename(ruta)) : ruta;
  const temporal = salida + '.' + randomUUID() + '.tmp.xlsx';
  try {
    await guardar(datos, temporal);
    comprobarCancelacion(opciones.signal);
    renameSync(temporal, salida);
    if (extraer && opciones.registros) opciones.registros[servicio] = { filas: datos, estadisticas: resumenFilas(datos, extraer, servicio) };
    return salida;
  } finally { await fs.rm(temporal, {force:true}); }
}
export async function capturarFallo(page, servicio, opciones, error) {
  if (!opciones.capturas || opciones.signal?.aborted || page.isClosed()) return;
  const carpeta = rutaDiagnostico(opciones, servicio);
  const id = randomUUID();
  try {
    await fs.mkdir(carpeta, {recursive:true});
    await page.screenshot({path:path.join(carpeta,id+'.png'),timeout:3000});
    await fs.writeFile(path.join(carpeta,id+'.txt'), String(error.message));
    console.log(`[${servicio}] Captura local: ${path.join(carpeta,id+'.png')}`);
  } catch (e) { console.warn(`[${servicio}] No se pudo guardar captura: ${e.message}`); }
}
