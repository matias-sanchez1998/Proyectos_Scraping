import { procesarCuenta } from '../core/procesarCuentaAysam.js';
import { cacheVigentePara, otraPrestadora } from '../core/configuracionConsulta.js';
import { escribirDiagnostico, esquemaRespuesta } from '../core/diagnosticoRed.js';
import { cuentaAysamValida } from '../core/estadosConsulta.js';
import { seleccionarReconsulta } from '../core/reconsulta.js';
import { seleccionarMuestra, comprobarCancelacion, guardarReporte } from '../core/diagnostico.js';
import { leerExcel, guardarExcel } from '../core/excel.js';
import { cargarCache, guardarEnCache } from '../core/cache.js';
import axios from 'axios';
import path from 'path';

const URL_AYSAM = "https://oficinavirtual.aysam.com.ar/recursos/includeActions/inc_getDetailCuenta.php";

async function consultarCuenta(numeroCuenta, recaptchaResponse = "", opciones = {}) {
    try {
        const partes = String(numeroCuenta).trim().split("-");

        if (partes.length !== 4) {
            throw new Error(`Formato de cuenta inválido: ${numeroCuenta}`);
        }

        const [inputNcSec1, inputNcSec2, inputNcSec3, inputNcSec4] = partes;
        const params = new URLSearchParams();

        params.append("inputNcSec1", inputNcSec1);
        params.append("inputNcSec2", inputNcSec2);
        params.append("inputNcSec3", inputNcSec3);
        params.append("inputNcSec4", inputNcSec4);
        params.append("isbb", "");
        params.append("o", "1");
        params.append("actions", "get-cta-home");
        params.append("recaptcha_response", recaptchaResponse);

        const response = await axios.post(URL_AYSAM, params.toString(), {
            headers: {
                Accept: "application/json",
                "Content-Type": "application/x-www-form-urlencoded",
                Origin: "https://oficinavirtual.aysam.com.ar",
                Referer: "https://oficinavirtual.aysam.com.ar/section/home-public/detail-cuenta/",
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            },
            timeout: 20000,
            signal: opciones.signal,
        });

        return {respuesta:response.data,httpStatus:response.status};
    } catch (error) {
        return {respuesta:{code:-1,error_message:error.message,data:null},httpStatus:error.response?.status??null};
    }
}


export const extraerAysam = c => String(c.AYSAM || c.aysam || "").trim();
export async function procesarAysam(rutaArchivoEntrada, progreso = () => {}, opciones = {}) {
    console.log('[*] Iniciando procesamiento de AYSAM...');
    
    const clientes = seleccionarReconsulta(seleccionarMuestra(await leerExcel(rutaArchivoEntrada), extraerAysam, opciones.limite), extraerAysam, opciones, "aysam");
    const resultados = [];
    const consultadas = new Map();
    const cache = (opciones.diagnostico ? {} : cargarCache('aysam'));
    let indice = 0, errores = 0;
    progreso(0, clientes.length, 0);
    for (const cliente of clientes) {
        comprobarCancelacion(opciones.signal);
        const antes = resultados.length;
        try {
            const cuenta = cliente.AYSAM || cliente.aysam; 
            if (!cuenta || /^-+$/.test(String(cuenta).trim())) {
                continue;
            }

            const cuentaStr = String(cuenta).trim();

            if (otraPrestadora(cuentaStr,"aysam")) {
                cache[cuentaStr]={estado:"NO CORRESPONDE",deudaTotal:null,mensaje:"Cuenta de otra prestadora",fecha:new Date().toISOString()};
                resultados.push({...cliente, ESTADO_AYSAM:"NO CORRESPONDE",DEUDA_TOTAL:"",DEUDA_VENCIDA:"",FACTURAS_PENDIENTES:""});
                continue;
            }
            if (!cuentaAysamValida(cuentaStr)) {
                cache[cuentaStr]={estado:"FORMATO INVÁLIDO",deudaTotal:null,mensaje:"Formato de cuenta inválido",fecha:new Date().toISOString()};
                resultados.push({
                    ...cliente,
                    ESTADO_AYSAM: 'FORMATO INVÁLIDO',
                    DEUDA_TOTAL: "", DEUDA_VENCIDA: "", FACTURAS_PENDIENTES: ""
                });
                continue;
            }

            if (consultadas.has(cuentaStr)) {
                resultados.push({...cliente, ...consultadas.get(cuentaStr), ORIGEN: 'MISMA CONSULTA'});
                continue;
            }
            // Revisar caché
            if (cacheVigentePara(cache[cuentaStr],opciones) && ["CON DEUDA","SIN DEUDA"].includes(cache[cuentaStr]?.estado) && Number.isFinite(cache[cuentaStr]?.deudaTotal)) {
                console.log(`⏩ Cuenta AYSAM ${cuentaStr} obtenida desde la caché.`);
                const c = cache[cuentaStr];
                resultados.push({
                    ...cliente,
                    ESTADO_AYSAM: c.estado,
                    TITULAR_AYSAM: c.titular,
                    DOMICILIO_AYSAM: c.domicilio,
                    DEUDA_TOTAL: c.deudaTotal || 0,
                    DEUDA_VENCIDA: c.deudaVencida || 0,
                    FACTURAS_PENDIENTES: c.cantidadFacturas || 0,
                    PLAN_DE_PAGO: c.tienePlanPago ? 'SÍ' : 'NO',
                    ...(c.avisoEstado ? { MENSAJE: c.avisoEstado } : {}),
                    ORIGEN: 'CACHE'
                });
                continue;
            }

            console.log(`[*] Consultando cuenta AYSAM: ${cuentaStr}`);
        
            try {
                if(opciones.intentos) opciones.intentos.aysam=(opciones.intentos.aysam||0)+1;
                const {respuesta:respuestaCruda,httpStatus} = await consultarCuenta(cuentaStr,"",opciones);
                comprobarCancelacion(opciones.signal);
                const datosProcesados = procesarCuenta(respuestaCruda);

                if (datosProcesados.estado === 'ERROR') {
                    await escribirDiagnostico(opciones,'aysam','estructura',{httpStatus,esquema:esquemaRespuesta(respuestaCruda),codigo:Number.isInteger(respuestaCruda?.code)?respuestaCruda.code:null});
                    console.log(`[X] Error en respuesta para ${cuentaStr}: ${datosProcesados.mensaje}`);
                    cache[cuentaStr]={estado:'ERROR API',deudaTotal:null,mensaje:datosProcesados.mensaje,fecha:new Date().toISOString()};
                    resultados.push({
                        ...cliente,
                        ESTADO_AYSAM: 'ERROR API',
                        MENSAJE: datosProcesados.mensaje,
                        DEUDA_TOTAL: "", DEUDA_VENCIDA: "", FACTURAS_PENDIENTES: ""
                    });
                } else {
                    // Guardar en caché si respondió con éxito
                    cache[cuentaStr] = {
                        estado: datosProcesados.estado,
                        ...(datosProcesados.avisoEstado ? { avisoEstado: datosProcesados.avisoEstado } : {}),
                        titular: datosProcesados.titular,
                        domicilio: datosProcesados.domicilio,
                        deudaTotal: datosProcesados.deudaTotal || 0,
                        deudaVencida: datosProcesados.deudaVencida || 0,
                        cantidadFacturas: datosProcesados.cantidadFacturas || 0,
                        tienePlanPago: datosProcesados.tienePlanPago || false,
                        vencimientos: datosProcesados.facturas.map(f => ({ fecha: f.vencimiento, monto: f.importe })),
                        fecha: new Date().toISOString()
                    };
                    // Guardado diferido hasta finalizar el servicio.

                    resultados.push({
                        ...cliente,
                        ESTADO_AYSAM: datosProcesados.estado,
                        TITULAR_AYSAM: datosProcesados.titular,
                        DOMICILIO_AYSAM: datosProcesados.domicilio,
                        DEUDA_TOTAL: datosProcesados.deudaTotal || 0,
                        DEUDA_VENCIDA: datosProcesados.deudaVencida || 0,
                        FACTURAS_PENDIENTES: datosProcesados.cantidadFacturas || 0,
                        PLAN_DE_PAGO: datosProcesados.tienePlanPago ? 'SÍ' : 'NO',
                        ...(datosProcesados.avisoEstado ? { MENSAJE: datosProcesados.avisoEstado } : {}),
                        ORIGEN: 'EN VIVO'
                    });
                }

                await new Promise(r => setTimeout(r, 200));

            } catch (error) {
                console.error(`[X] Error consultando cuenta ${cuentaStr}: ${error.message}`);
                cache[cuentaStr]={estado:"ERROR CONEXIÓN",deudaTotal:null,mensaje:error.message,fecha:new Date().toISOString()};
                resultados.push({
                    ...cliente,
                    ESTADO_AYSAM: 'ERROR CONEXIÓN',
                    DEUDA_TOTAL: "", DEUDA_VENCIDA: "", FACTURAS_PENDIENTES: ""
                });
            }
        } finally {
            if (resultados.length > antes && extraerAysam(cliente)) {
                const f=resultados.at(-1);
                consultadas.set(extraerAysam(cliente), Object.fromEntries(["ESTADO_AYSAM", "TITULAR_AYSAM", "DOMICILIO_AYSAM", "DEUDA_TOTAL", "DEUDA_VENCIDA", "FACTURAS_PENDIENTES", "PLAN_DE_PAGO", "ORIGEN", "MENSAJE"].filter(k=>Object.hasOwn(f,k)).map(k=>[k,f[k]])));
            }
            indice++;
            if (resultados.length > antes && /ERROR|INV[ÁA]LIDO/.test(resultados.at(-1).ESTADO_AYSAM || '')) errores++;
            progreso(indice, clientes.length, errores);
        }
    }

    const rutaSalida = path.join(process.cwd(), 'resultados', 'Deudas_AYSAM_Actualizado.xlsx');
    const archivo = await guardarReporte(resultados, rutaSalida, opciones, 'aysam', guardarExcel, extraerAysam);
    if (!opciones.diagnostico) guardarEnCache('aysam', cache);
    
    console.log('[+] Procesamiento de AYSAM finalizado.');
    return archivo;
}