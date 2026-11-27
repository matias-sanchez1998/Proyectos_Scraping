import { resumirRed } from './redRendimiento.js';
import { crearCoordinadorNavegador } from './concurrenciaGlobal.js';
import { resumirEtapas } from './tiemposConsulta.js';
import { monitorRecursos } from './metricasConsulta.js';
// Coordinador independiente de Express y de los scrapers: facilita pruebas.
export function estadoInicial(servicios) {
  return Object.fromEntries(servicios.map(s => [s, {
    actual: 0, total: 0, porcentaje: 0, estado: 'pendiente', errores: 0,
  }]));
}

export function resumirProgreso(estados, activo = false) {
  const servicios = Object.values(estados);
  const actual = servicios.reduce((n, s) => n + s.actual, 0);
  const total = servicios.reduce((n, s) => n + s.total, 0);
  // Peso igual por prestadora mientras aún se están leyendo los Excel.
  const porcentaje = servicios.length ? Math.round(servicios.reduce((n, s) => n + s.porcentaje, 0) / servicios.length) : 0;
  return { actual, total, porcentaje, activo, servicios: Object.fromEntries(Object.entries(estados).map(([k, v]) => [k, { ...v }])) };
}

export async function ejecutarServicios(procesadores, servicios, ruta, notificar = () => {}, opciones = {}) {
  const estados = estadoInicial(servicios);
  opciones.coordinadorNavegador = crearCoordinadorNavegador(servicios, opciones.concurrencias, opciones.limiteNavegador);
  opciones.tiemposEtapas = {}; opciones.navegadoresAbiertos = {}; opciones.redRendimiento = {};
  const monitor = monitorRecursos();
  opciones.intentos = {}; opciones.reintentos = {}; opciones.picosConcurrencia = {}; opciones.registros ??= {};
  const publicar = () => notificar(resumirProgreso(estados, true));
  publicar();
  const resultados = await Promise.allSettled(servicios.map(async servicio => {
    const estado = estados[servicio];
    const inicio = Date.now();
    estado.estado = 'en curso';
    publicar();
    try {
      const archivo = await procesadores[servicio](ruta, (actual, total, errores = 0) => {
        estado.actual = actual;
        estado.total = total;
        estado.errores = errores;
        estado.porcentaje = total ? Math.round(actual / total * 100) : 0;
        publicar();
      }, opciones);
      estado.estado = estado.errores ? 'con advertencias' : 'finalizado';
      estado.actual = estado.total;
      estado.porcentaje = 100;
      return archivo;
    } catch (error) {
      estado.estado = opciones.signal?.aborted ? 'cancelado' : 'error';
      estado.mensaje = error.message;
      throw error;
    } finally {
      opciones.coordinadorNavegador.terminar(servicio);
      estado.duracionMs = Date.now() - inicio;
      if (opciones.registros[servicio]) Object.assign(estado, opciones.registros[servicio].estadisticas);
      estado.intentos=opciones.intentos[servicio]||0; estado.reintentos=opciones.reintentos[servicio]||0;
      if (["edemsa","ecogas"].includes(servicio)) estado.picoConcurrencia=opciones.picosConcurrencia[servicio]||0;
      if (["edemsa","ecogas"].includes(servicio)) {
        estado.navegadoresAbiertos=opciones.navegadoresAbiertos[servicio]||0;
        estado.etapas=resumirEtapas(opciones.tiemposEtapas[servicio]);
        estado.red=resumirRed(opciones.redRendimiento[servicio]);
      }
      publicar();
    }
  }));
  const resumen = resumirProgreso(estados, false);
  resumen.recursos = monitor.cerrar();
  resumen.navegador = opciones.coordinadorNavegador.resumen();
  notificar(resumen);
  return { resumen, resultados: resultados.map((r, i) => ({ servicio: servicios[i], ...r })) };
}
