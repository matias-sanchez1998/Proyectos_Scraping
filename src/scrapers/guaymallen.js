import { cacheVigentePara } from '../core/configuracionConsulta.js';
import { seleccionarReconsulta } from '../core/reconsulta.js';
import { seleccionarMuestra, comprobarCancelacion, guardarReporte } from '../core/diagnostico.js';
import { leerExcel, guardarExcel } from '../core/excel.js';
import { cargarCache, guardarEnCache } from '../core/cache.js';
import axios from 'axios';
import path from 'path';

const URL_GUAYMALLEN = "https://ventanillaunica.guaymallen.gob.ar/api/pagos/payment-intent";

async function consultarPadron(codigo) {
    try {
        const response = await axios.get(URL_GUAYMALLEN, {
            params: {
                action: "buscar",
                tipo: "Inm",
                codigo: codigo,
            },
            headers: {
                Accept: "*/*",
                Referer: "https://ventanillaunica.guaymallen.gob.ar/pagos",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            },
            timeout: 15000,
        });

        return response.data;
    } catch (error) {
        return {
            success: false,
            error: error.message,
        };
    }
}

function procesarResultado(resultado, padron) {
    if (!resultado || !resultado.success) {
        return {
            padron,
            estado: "ERROR",
            titular: null,
            cuil: null,
            nomenclatura: null,
            cuotas: [],
            cantidadCuotas: 0,
            total: 0,
            mensaje: resultado?.error || "Error desconocido",
        };
    }

    if (!resultado.data || resultado.data.length === 0) {
        return {
            padron,
            estado: "SIN DEUDA",
            titular: null,
            cuil: null,
            nomenclatura: null,
            cuotas: [],
            cantidadCuotas: 0,
            total: 0,
            mensaje: "No se encontraron deudas para el código ingresado.",
        };
    }

    const servicio = resultado.data[0];
    const cuotas = servicio.installments || [];

    const cuotasProcesadas = cuotas.map((cuota) => ({
        anio: cuota.year,
        numero: cuota.number,
        referencia: cuota.reference,
        capital: Number(cuota.capital || 0),
        interes: Number(cuota.interest || 0),
        total: Number(cuota.capital || 0) + Number(cuota.interest || 0),
        vencimiento: cuota.dueDate,
        descripcion: cuota.description,
    }));

    const total = cuotasProcesadas.reduce(
        (acumulado, cuota) => acumulado + cuota.total,
        0
    );

    return {
        padron,
        estado: cuotas.length > 0 ? "CON DEUDA" : "SIN DEUDA",
        titular: servicio.holderName || null,
        cuil: servicio.holderCuil || null,
        nomenclatura: servicio.observation || null,
        cuotas: cuotasProcesadas,
        cantidadCuotas: cuotasProcesadas.length,
        total,
    };
}

export const extraerGuaymallen = c => String(c.MUNICIPALIDAD || c.Municipalidad || c.PADRON || c.Padron || c.padron || "").trim();
export async function procesarGuaymallen(rutaArchivoEntrada, progreso = () => {}, opciones = {}) {
    console.log('[*] Iniciando procesamiento de Municipalidad de Guaymallén...');

    const clientes = seleccionarReconsulta(seleccionarMuestra(await leerExcel(rutaArchivoEntrada), extraerGuaymallen, opciones.limite), extraerGuaymallen, opciones, "guaymallen");
    const resultados = [];
    const consultadas = new Map();
    const cache = (opciones.diagnostico ? {} : cargarCache('guaymallen'));

    let indice = 0, errores = 0;
    progreso(0, clientes.length, 0);
    for (const cliente of clientes) {
        comprobarCancelacion(opciones.signal);
        const antes = resultados.length;
        try {
            const padron = cliente.MUNICIPALIDAD || cliente.Municipalidad || cliente.PADRON || cliente.Padron || cliente.padron;

            if (!padron || /^-+$/.test(String(padron).trim())) {
                continue;
            }

            const padronStr = String(padron).trim();

            if (consultadas.has(padronStr)) {
                resultados.push({...cliente, ...consultadas.get(padronStr), ORIGEN: 'MISMA CONSULTA'});
                continue;
            }
            // Revisar caché
            if (cacheVigentePara(cache[padronStr],opciones) && ["CON DEUDA","SIN DEUDA"].includes(cache[padronStr]?.estado) && Number.isFinite(cache[padronStr]?.total)) {
                console.log(`⏩ Padrón Guaymallén ${padronStr} obtenido desde la caché.`);
                const c = cache[padronStr];
                resultados.push({
                    ...cliente,
                    ESTADO_MUNI: c.estado,
                    TITULAR_MUNI: c.titular || 'N/D',
                    CUIL_MUNI: c.cuil || 'N/D',
                    NOMENCLATURA: c.nomenclatura || 'N/D',
                    DEUDA_TOTAL_MUNI: c.total,
                    CANTIDAD_CUOTAS: c.cantidadCuotas,
                    MENSAJE: c.mensaje || '',
                    ORIGEN: 'CACHE'
                });
                continue;
            }

            console.log(`[*] Consultando Padrón Guaymallén: ${padronStr}`);

           try {
                if(opciones.intentos) opciones.intentos.guaymallen=(opciones.intentos.guaymallen||0)+1;
                const raw = await consultarPadron(padronStr);
                const res = procesarResultado(raw, padronStr);

                if (res.estado !== 'ERROR') {
                    cache[padronStr] = {
                        estado: res.estado,
                        titular: res.titular,
                        cuil: res.cuil,
                        nomenclatura: res.nomenclatura,
                        total: res.total,
                        cantidadCuotas: res.cantidadCuotas,
    vencimientos: res.cuotas.map(c => ({ fecha: c.vencimiento, monto: c.total })),
                        mensaje: res.mensaje,
                        fecha: new Date().toISOString()
                    };
                    // Guardado diferido hasta finalizar el servicio.
                } else { cache[padronStr]={estado:"ERROR",total:null,mensaje:res.mensaje,fecha:new Date().toISOString()}; }

                resultados.push({
                    ...cliente,
                    ESTADO_MUNI: res.estado,
                    TITULAR_MUNI: res.titular || 'N/D',
                    CUIL_MUNI: res.cuil || 'N/D',
                    NOMENCLATURA: res.nomenclatura || 'N/D',
                    DEUDA_TOTAL_MUNI: res.estado === "ERROR" ? "" : res.total,
                    CANTIDAD_CUOTAS: res.estado === "ERROR" ? "" : res.cantidadCuotas,
                    MENSAJE: res.mensaje || '',
                    ORIGEN: 'EN VIVO'
                });

                await new Promise((resolve) => setTimeout(resolve, 300));
            } catch (err) {
                console.error(`[X] Error con padrón ${padronStr}: ${err.message}`);
                cache[padronStr]={estado:"ERROR CONEXIÓN",total:null,mensaje:err.message,fecha:new Date().toISOString()};
                resultados.push({
                    ...cliente,
                    ESTADO_MUNI: 'ERROR CONEXIÓN',
                    TITULAR_MUNI: 'N/D',
                    DEUDA_TOTAL_MUNI: "",
                    CANTIDAD_CUOTAS: "",
                    MENSAJE: err.message
                });
            }
        } finally {
            if (resultados.length > antes && extraerGuaymallen(cliente)) {
                const f=resultados.at(-1);
                consultadas.set(extraerGuaymallen(cliente), Object.fromEntries(["ESTADO_MUNI", "TITULAR_MUNI", "CUIL_MUNI", "NOMENCLATURA", "DEUDA_TOTAL_MUNI", "CANTIDAD_CUOTAS", "MENSAJE", "ORIGEN"].filter(k=>Object.hasOwn(f,k)).map(k=>[k,f[k]])));
            }
            indice++;
            if (resultados.length > antes && /ERROR|INV[ÁA]LIDO/.test(resultados.at(-1).ESTADO_MUNI || '')) errores++;
            progreso(indice, clientes.length, errores);
        }
    }

    const rutaSalida = path.join(process.cwd(), 'resultados', 'Deudas_Guaymallen_Actualizado.xlsx');
    const archivo = await guardarReporte(resultados, rutaSalida, opciones, 'guaymallen', guardarExcel, extraerGuaymallen);
    if (!opciones.diagnostico) guardarEnCache('guaymallen', cache);

    console.log('[+] Procesamiento de Guaymallén finalizado.');
    return archivo;
}