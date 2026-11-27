import { observarRendimientoRed } from '../core/redRendimiento.js';
import { medirEtapas } from '../core/tiemposConsulta.js';
import { cacheVigentePara } from '../core/configuracionConsulta.js';
import { ecogasSinDeuda } from '../core/estadosConsulta.js';
import { seleccionarReconsulta } from '../core/reconsulta.js';
import { consultarConPlaywright } from '../core/playwrightConsultas.js';
import { seleccionarMuestra, comprobarCancelacion, guardarReporte } from '../core/diagnostico.js';
import { procesarFilasCrawlee } from '../core/crawleeConsultas.js';
import { leerExcel, guardarExcel } from '../core/excel.js';
import { cargarCache, guardarEnCache } from '../core/cache.js';
import { resolverCaptcha } from '../core/capsolver.js';
import path from 'path';

const URL_ECOGAS = 'https://autogestion.ecogas.com.ar/uiextranet/ingreso?s=p&c=0';

const CONCURRENCIA = Math.max(1, Math.min(3, Math.floor(Number(process.env.ECOGAS_CONCURRENCIA) || 2)));

async function obtenerSiteKey(page) {
    const siteKey = await page.evaluate(() => {
        const iframe = document.querySelector('iframe[src*="recaptcha"]');
        if (iframe) {
            const match = iframe.src.match(/[?&]k=([^&]+)/);
            if (match && match[1]) return match[1];
        }
        const el = document.querySelector('.g-recaptcha, [data-sitekey]');
        if (el && el.getAttribute('data-sitekey')) {
            return el.getAttribute('data-sitekey');
        }
        return null;
    });

    return siteKey || '6LfEcmcUAAAAAMsSJl579rDd5nw7eArUZn7AFNqY';
}

function convertirImporte(texto) {
    if (!texto) return 0;
    const t = String(texto).trim();
    if (t.includes('/') || t.includes('-')) return 0;

    const match = t.match(/[\d.,]+/);
    if (!match) return 0;
    
    let limpio = match[0];
    if (limpio.includes(',') && limpio.includes('.')) {
        limpio = limpio.replace(/\./g, '').replace(',', '.');
    } else if (limpio.includes(',')) {
        limpio = limpio.replace(',', '.');
    }

    const numero = parseFloat(limpio);
    return Number.isFinite(numero) ? numero : 0;
}

async function consultarEcogas(page, nroClienteStr, opciones = {}, red) {
    const etapa = medirEtapas(opciones,"ecogas");
    // Optimización: bloquea imágenes y fuentes para que cargue ultra rápido
    await page.route('**/*.{png,jpg,jpeg,gif,svg,woff,woff2}', route => { red?.bloqueo(route.request()); return route.abort(); });

    await page.goto(URL_ECOGAS, { waitUntil: 'domcontentloaded', timeout: 60000 });

    await page.waitForSelector('#cliente', { timeout: 20000 });
    etapa('formulario visible');
    await page.fill('#cliente', nroClienteStr);
    comprobarCancelacion(opciones.signal);

    const siteKey = await obtenerSiteKey(page);
    const token = await resolverCaptcha(page.url(), siteKey);

    etapa('respuesta del servicio externo');
    comprobarCancelacion(opciones.signal);
    if (!token) throw new Error('No se obtuvo token de captcha');

    await page.evaluate((captchaToken) => {
        let input = document.querySelector('textarea[name="g-recaptcha-response"]') || document.querySelector('#g-recaptcha-response');
        if (!input) {
            input = document.createElement('textarea');
            input.id = 'g-recaptcha-response';
            input.name = 'g-recaptcha-response';
            input.style.display = 'none';
            document.forms[0].appendChild(input);
        }
        input.value = captchaToken;
    }, token);

    await Promise.all([
        page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {}),
        page.evaluate(() => {
            const form = document.querySelector('form');
            if (form) form.submit();
            else {
                const btn = document.querySelector('#btnBuscar, button[type="submit"]');
                if (btn) btn.click();
            }
        })
    ]);

    etapa("navegación de consulta finalizada");
    await page.waitForTimeout(1500);

    const { filasTabla, texto } = await page.evaluate(() => {
        const texto = document.body.innerText;
        if (!document.querySelector("#tbl_adeudados")) return { filasTabla: null, texto };
        return { texto, filasTabla: [...document.querySelectorAll('#tbl_adeudados tbody tr')]
            .map(tr => [...tr.querySelectorAll('td')].map(td => td.innerText.trim()))
            .filter(tds => tds.length > 0) };
    });

    etapa("lectura del resultado");
    if (ecogasSinDeuda(texto, filasTabla)) return { estado:'AL DÍA', total:0, cantidad:0, vencimientos:[], ceroConfirmado:true };
    if (!filasTabla?.length) throw new Error('Ecogas no mostró facturas ni una confirmación explícita de saldo cero.');
    let totalMonto = 0;
    let cantComprobantes = filasTabla.length;
    let vencimientos = [];

    for (const tds of filasTabla) {
        let montoFila = 0;
        let vtoFila = ''; 
        
        for (const textoCelda of tds) {
            const valor = convertirImporte(textoCelda);
            if (valor > montoFila) montoFila = valor;

            if (/^\d{2}\/\d{2}\/\d{4}$/.test(textoCelda)) {
                if (!vtoFila) {
                    vtoFila = textoCelda;
                } else {
                    const [d1, m1, a1] = vtoFila.split('/');
                    const [d2, m2, a2] = textoCelda.split('/');
                    const f1 = new Date(a1, m1 - 1, d1);
                    const f2 = new Date(a2, m2 - 1, d2);
                    if (f2 > f1) vtoFila = textoCelda;
                }
            }
        }

        if (vtoFila) vencimientos.push({ fecha: vtoFila, monto: montoFila });
        totalMonto += montoFila;
    }

    if (filasTabla.length && totalMonto === 0) throw new Error('Ecogas devolvió filas sin importes válidos.');
    return { estado: totalMonto > 0 ? 'CON DEUDA' : 'AL DÍA', total: totalMonto, cantidad: cantComprobantes, vencimientos };
}

export function extraerEcogas(cliente) {
            // Misma prioridad que el resumen: ECOGAS, CLIENTE o GAS, sin campos derivados.
            for (const [key, val] of Object.entries(cliente)) {
                const k = key.trim().toUpperCase();
                if (/ESTADO|TITULAR|DOMICILIO|DEUDA|CANTIDAD|MENSAJE/.test(k)) continue;
                const cuenta = String(val ?? '').trim();
                if (/ECOGAS|CLIENTE|GAS/.test(k) && cuenta && !/^-+$/.test(cuenta)) return cuenta;
            }
            return '';
        }

export async function procesarEcogas(rutaArchivoEntrada, progreso = () => {}, opciones = {}) {
    const clientes = seleccionarReconsulta(seleccionarMuestra(await leerExcel(rutaArchivoEntrada), extraerEcogas, opciones.limite), extraerEcogas, opciones, "ecogas");
    const cache = (opciones.diagnostico ? {} : cargarCache('ecogas'));
    const resultados = await procesarFilasCrawlee({
        clientes, progreso, opciones, ejecutar: opciones.motores?.ecogas === "playwright" ? consultarConPlaywright : undefined, servicio: 'ecogas', url: URL_ECOGAS,
        concurrencia: opciones.concurrencias?.ecogas ?? CONCURRENCIA, reintentos: 0, timeoutMs: 180000,
        extraerCuenta: extraerEcogas,
        desdeCache(cuenta) {
            const c = cache[cuenta];
            return cacheVigentePara(c,opciones) && c && ((c.estado === 'CON DEUDA' && Number.isFinite(c.total) && c.total > 0) || (c.estado === 'AL DÍA' && c.total === 0 && c.ceroConfirmado === true)) ? c : null;
        },
        async consultar(page, cuenta, opciones) {
            const red=observarRendimientoRed(page,"ecogas",opciones);
            try { return await consultarEcogas(page,cuenta,opciones,red); } finally { red.cerrar(); }
        },
        alTerminar(cuenta, dato, error) {
            cache[cuenta] = error ? { estado: 'ERROR CONSULTA', total: null, cantidad: null, vencimientos: [], mensaje: error.message, fecha: new Date().toISOString() }
                : { ...dato, fecha: new Date().toISOString() };
            // La caché se publica solo al finalizar el servicio.
        },
        construirFila(cliente, cuenta, dato, error, origen) {
            return { ...cliente, ESTADO_ECOGAS: error ? 'ERROR CONSULTA' : dato.estado,
                DEUDA_TOTAL_ECOGAS: error ? '' : dato.total, CANTIDAD_COMPROBANTES: error ? '' : dato.cantidad,
                ORIGEN: origen, MENSAJE: error ? error.message : '' };
        },
    });
    const salida = path.join(process.cwd(), 'resultados', 'Deudas_Ecogas_Actualizado.xlsx');
    const archivo = await guardarReporte(resultados, salida, opciones, "ecogas", guardarExcel, extraerEcogas);
    if (!opciones.diagnostico) guardarEnCache("ecogas", cache);
    return archivo;
}
