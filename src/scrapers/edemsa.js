import { observarRendimientoRed } from '../core/redRendimiento.js';
import { instalarBloqueoEdemsa, medirCacheHttpEdemsa } from '../core/bloqueoEdemsa.js';
import { medirEtapas } from '../core/tiemposConsulta.js';
import { cacheVigentePara, otraPrestadora } from '../core/configuracionConsulta.js';
import { observarRedEdemsa } from '../core/diagnosticoRed.js';
import { verificacionSeguridad, errorSeguridad } from '../core/estadosConsulta.js';
import { seleccionarReconsulta } from '../core/reconsulta.js';
import { consultarConPlaywright } from '../core/playwrightConsultas.js';
import { seleccionarMuestra, comprobarCancelacion, guardarReporte } from '../core/diagnostico.js';
/**
 * Oficina virtual nueva de EDEMSA: consulta por NIC sin CAPTCHA.
 * Conserva procesarEdemsa(rutaExcel), las columnas y la caché.
 * El saldo se lee del campo Total de la consulta actual.
 */

import { procesarFilasCrawlee } from "../core/crawleeConsultas.js";
import { leerExcel, guardarExcel } from "../core/excel.js";
import { cargarCache, guardarEnCache } from "../core/cache.js";
import path from "node:path";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";

const RAIZ_PROYECTO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const URL_CONSULTA = "https://oficinavirtual.edemsa.com/iniciar-sesion/nic";

const VERSION_CACHE = "edemsa-nic-cuotas-v4-front";

const CONCURRENCIA = Math.max(
  1,
  Math.min(3, Number(process.env.EDEMSA_CONCURRENCIA) || 2),
);

const normalizar = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const limpio = (s) =>
  String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();

async function conLimite(promesa, ms, mensaje, alVencer = () => {}) {
  let timer;

  try {
    return await Promise.race([
      promesa,
      new Promise((_, rechazar) => {
        timer = setTimeout(() => {
          try {
            alVencer();
          } catch {}

          rechazar(new Error(mensaje));
        }, ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export function convertirImporteEdemsa(valor) {
  if (typeof valor === "number") {
    return Number.isFinite(valor) && valor >= 0 ? valor : null;
  }

  let s = String(valor ?? "")
    .replace(/\u00a0/g, " ")
    .trim();

  s = s.replace(/^\$\s*/, "").replace(/\s/g, "");

  if (!/^\d[\d.,]*$/.test(s)) return null;

  if (s.includes(",")) {
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(s)) {
      return null;
    }

    s = s.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(?:\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, "");
  } else if (!/^\d+(?:\.\d{1,2})?$/.test(s)) {
    return null;
  }

  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// Compatibilidad adicional para el detalle de facturas.
// El saldo total siempre se obtiene de la pantalla.
function detalleDesdeJson(respuestas) {
  const facturas = [];
  const vistas = new Set();
  let visitados = 0;

  const valor = (objeto, claves) =>
    Object.entries(objeto).find(([k]) => claves.includes(normalizar(k)))?.[1];

  function visitar(objeto, profundidad = 0) {
    if (
      !objeto ||
      typeof objeto !== "object" ||
      profundidad > 10 ||
      ++visitados > 10000
    ) {
      return;
    }

    if (Array.isArray(objeto)) {
      objeto.slice(0, 300).forEach((v) => {
        visitar(v, profundidad + 1);
      });
      return;
    }

    const estado = normalizar(
      valor(objeto, ["estadofactura", "estadopago", "estado", "situacion"]),
    );

    const numero = limpio(
      valor(objeto, ["numerofactura", "nrofactura", "factura", "comprobante"]),
    );

    const fecha = limpio(
      valor(objeto, ["fechavencimiento", "vencimiento", "fecha1vencimiento"]),
    );

    const cuota = limpio(valor(objeto, ["cuota", "numerocuota", "nrocuota"]));

    const monto = convertirImporteEdemsa(
      valor(objeto, [
        "importependiente",
        "saldo",
        "importeadeudado",
        "importe",
        "monto",
        "total",
      ]),
    );

    const pendiente =
      /^(pendiente|impaga|impago|adeudada|vencida|vencido|nopagada|unpaid|overdue)$/.test(
        estado,
      );

    if (pendiente && numero && fecha && monto !== null) {
      const clave = [numero, fecha, cuota].join("|");

      if (!vistas.has(clave)) {
        vistas.add(clave);
        facturas.push({ numero, fecha, cuota, monto });
      }
    }

    Object.values(objeto).forEach((v) => {
      if (v && typeof v === "object") {
        visitar(v, profundidad + 1);
      }
    });
  }

  respuestas.forEach((r) => visitar(r));
  return facturas;
}

export function interpretarResumenEdemsa(resumen, respuestas = []) {
  if (!resumen?.esConsulta || !resumen.titular || !resumen.direccion) {
    throw new Error("La página no mostró los datos de la consulta.");
  }

  const deudaTotal = convertirImporteEdemsa(resumen.total);

  if (deudaTotal === null) {
    throw new Error("No se pudo leer el campo Total.");
  }

  const sinFacturas = /no\s+existen\s+facturas\s+adeudadas/i.test(
    resumen.texto || "",
  );

  if ((deudaTotal > 0 && sinFacturas) || (deudaTotal === 0 && !sinFacturas)) {
    throw new Error("El saldo y el listado de facturas todavía no coinciden.");
  }

  const unicas = new Map();

  for (const fila of resumen.facturas || []) {
    const pendiente =
      /^(pendiente|impaga|impago|adeudada|vencida|vencido)$/.test(
        normalizar(fila.estado),
      );

    if (!pendiente) continue;

    const monto = convertirImporteEdemsa(fila.importe);

    if (!fila.numero || !fila.fecha || !fila.cuota || monto === null) {
      continue;
    }

    const clave = [fila.numero, fila.cuota, fila.fecha].join("|");

    const anterior = unicas.get(clave);

    if (anterior && anterior.monto !== monto) {
      throw new Error(
        "El importe de una cuota cambió durante la consulta. " +
          "Volvé a consultar.",
      );
    }

    unicas.set(clave, {
      numero: limpio(fila.numero),
      periodo: limpio(fila.periodo),
      cuota: limpio(fila.cuota),
      fecha: limpio(fila.fecha),
      monto,
    });
  }

  let facturas =
    deudaTotal > 0
      ? resumen.facturas?.length
        ? [...unicas.values()]
        : detalleDesdeJson(respuestas)
      : [];

  const suma = facturas.reduce(
    (total, factura) => total + Math.round(factura.monto * 100),
    0,
  );

  const detalleVerificado =
    !resumen.paginacionIncompleta &&
    (deudaTotal === 0 ||
      (facturas.length > 0 && suma === Math.round(deudaTotal * 100)));

  if (!detalleVerificado) facturas = [];

  return {
    estado: deudaTotal > 0 ? "CON DEUDA" : "AL DÍA",
    titular: limpio(resumen.titular),
    direccion: limpio(resumen.direccion),
    deudaTotal,

    // Conserva el conteo de cuotas usado por el Excel anterior.
    cantidadFacturas: detalleVerificado ? facturas.length : "",

    cantidadComprobantes: detalleVerificado
      ? new Set(facturas.map((f) => f.numero)).size
      : "",

    vencimientos: facturas.map((f) => ({
      fecha: f.fecha,
      monto: f.monto,
    })),

    detalleFacturas: facturas,
    detalleVerificado,

    mensaje: detalleVerificado
      ? ""
      : "Saldo leído del sitio. No se pudo verificar el detalle " +
        "completo de cuotas; revisar la oficina virtual.",
  };
}

async function leerResumen(page, incluirEstado = false) {
  return page.evaluate((incluirEstado) => {
    const main = document.querySelector("main");
    const estado = incluirEstado ? { textoPagina: document.body?.innerText || "", alertas: [...document.querySelectorAll('[role="alert"]')].map(el=>el.textContent) } : {};
    if (!main) return { esConsulta: false, ...estado };

    const parrafos = [...main.querySelectorAll("p")];

    const siguiente = (etiqueta) => {
      const parrafo = parrafos.find(
        (p) => p.textContent.trim().toLowerCase() === etiqueta.toLowerCase(),
      );

      return parrafo?.nextElementSibling?.textContent.trim() || "";
    };

    const esConsulta = !!parrafos.find(p => p.textContent.trim() === "Titular de la cuenta:");
    // Mientras no exista el resumen, no recorrer tablas de la pantalla de ingreso.
    if (incluirEstado && (!esConsulta || !siguiente("Total:"))) return { esConsulta, ...estado };
    const facturas = [];

    for (const tabla of main.querySelectorAll("table")) {
      let contenedor = tabla.parentElement;

      while (
        contenedor &&
        contenedor !== main &&
        !contenedor.querySelector("strong")
      ) {
        contenedor = contenedor.parentElement;
      }

      const encabezado = contenedor?.querySelector("strong")?.textContent || "";

      const datos = encabezado.match(
        /Factura\s*N[°ºo]?\s*(\S+)\s*-\s*Per[ií]odo:\s*(\d{4}-\d{2})/i,
      );

      if (!datos) continue;

      for (const fila of tabla.querySelectorAll("tbody tr")) {
        const celda = (etiqueta) =>
          fila
            .querySelector('td[data-label="' + etiqueta + '"]')
            ?.textContent.trim() || "";

        facturas.push({
          numero: datos[1],
          periodo: datos[2],
          cuota: celda("VENCIMIENTO"),
          importe: celda("IMPORTE"),
          fecha: celda("FECHA DE VTO"),
          estado: celda("ESTADO DE PAGO"),
        });
      }
    }

    const huella = [...main.querySelectorAll("strong, table")]
      .map((elemento) => elemento.textContent)
      .join("|");

    return {
      esConsulta,
      ...estado,
      titular: siguiente("Titular de la cuenta:"),
      direccion: siguiente("Dirección del suministro:"),
      total: siguiente("Total:"),
      texto: main.innerText.slice(0, 100000),
      facturas,
      huella,
    };
  }, incluirEstado);
}

async function leerTodasLasFacturas(page) {
  // El total puede aparecer antes que las tablas.
  await page
    .waitForFunction(
      () => {
        const main = document.querySelector("main");

        return (
          main &&
          (main.querySelector("table tbody tr") ||
            /no\s+existen\s+facturas\s+adeudadas/i.test(main.innerText))
        );
      },
      null,
      { timeout: 10000 },
    )
    .catch(() => {});

  const acumuladas = [];
  const vistas = new Set();
  let resumen;

  for (let pagina = 0; pagina < 100; pagina++) {
    resumen = await leerResumen(page);

    if (vistas.has(resumen.huella)) {
      return {
        ...resumen,
        facturas: acumuladas,
        paginacionIncompleta: true,
      };
    }

    vistas.add(resumen.huella);
    acumuladas.push(...(resumen.facturas || []));

    const siguiente = page.locator(
      'main button:has(svg[data-testid="NavigateNextIcon"])',
    );

    if ((await siguiente.count()) === 0 || (await siguiente.isDisabled())) {
      return {
        ...resumen,
        facturas: acumuladas,
      };
    }

    const huella = resumen.huella;

    await siguiente.click();

    try {
      await page.waitForFunction(
        (anterior) => {
          const main = document.querySelector("main");

          const actual =
            main &&
            [...main.querySelectorAll("strong, table")]
              .map((elemento) => elemento.textContent)
              .join("|");

          return !!main?.querySelector("table tbody tr") && actual !== anterior;
        },
        huella,
        { timeout: 15000 },
      );

      await page
        .waitForLoadState("networkidle", {
          timeout: 5000,
        })
        .catch(() => {});
    } catch {
      return {
        ...resumen,
        facturas: acumuladas,
        paginacionIncompleta: true,
      };
    }
  }

  return {
    ...resumen,
    facturas: acumuladas,
    paginacionIncompleta: true,
  };
}

export async function consultarNIC(page, nic, opciones = {}) {
  const etapa = medirEtapas(opciones,"edemsa");
  const cuenta = String(nic ?? "").trim();

  if (!/^\d+$/.test(cuenta)) {
    throw new Error("El NIC debe contener únicamente números.");
  }

  await page.goto(URL_CONSULTA, {
    waitUntil: "domcontentloaded",
    timeout: 60000,
  });

  const input = page.getByPlaceholder("Ingresa tu NIC", { exact: true });

  try {
    await input.waitFor({ state: "visible", timeout: 25000 });
  } catch (error) {
    const texto = await page.locator("body").innerText({timeout:2000}).catch(()=> "");
    if (verificacionSeguridad(texto)) throw errorSeguridad();
    throw error;
  }

  etapa("formulario visible");
  await input.fill(cuenta);

  const respuestas = [];
  const pendientes = new Set();

  const recibir = (response) => {
    const tipo = response.request().resourceType();

    if (
      !["xhr", "fetch"].includes(tipo) ||
      !response.ok() ||
      respuestas.length >= 30
    ) {
      return;
    }

    const host = new URL(response.url()).hostname;
    const contentType = response.headers()["content-type"] || "";

    if (
      !/(^|\.)edemsa\.com(?:\.ar)?$/.test(host) ||
      !/json/i.test(contentType)
    ) {
      return;
    }

    const promesa = response
      .json()
      .then((datos) => respuestas.push(datos))
      .catch(() => {})
      .finally(() => pendientes.delete(promesa));

    pendientes.add(promesa);
  };

  page.on("response", recibir);

  try {
    await page
      .getByRole("button", {
        name: "Consultar",
        exact: true,
      })
      .click({ timeout: 15000 });
    etapa("consulta enviada");

    let ultimoError = "La consulta no mostró un resultado.";

    let primerResumen = 0;
    const limite = Date.now() + 30000;

    while (Date.now() < limite) {
      comprobarCancelacion(opciones.signal);
      const resumen = await leerResumen(page, true).catch(() => ({ esConsulta: false }));
      if (verificacionSeguridad(resumen.textoPagina)) throw errorSeguridad();

      if (resumen.esConsulta && resumen.total) {
        try {
          if (!primerResumen) {
            primerResumen = Date.now();
            etapa("primer resultado");
          }

          const resumenCompleto =
            convertirImporteEdemsa(resumen.total) > 0
              ? await leerTodasLasFacturas(page)
              : resumen;

          let dato = interpretarResumenEdemsa(resumenCompleto, respuestas);
          // Si la pantalla ya confirma saldo y detalle, no esperar JSON auxiliar.
          // Para datos incompletos se mantiene la espera y validación anteriores.
          if (!dato.detalleVerificado && pendientes.size) {
            await conLimite(Promise.allSettled([...pendientes]), 1000, "JSON pendiente").catch(() => {});
            dato = interpretarResumenEdemsa(resumenCompleto, respuestas);
          }
          if (dato.detalleVerificado || Date.now() - primerResumen >= 4000) {
            etapa("resultado interpretado");
            return dato;
          }
        } catch (error) {
          ultimoError = error.message;
        }
      } else {
        const alertas = resumen.alertas || [];

        const error = alertas
          .map(limpio)
          .find((texto) =>
            /no\s+(?:se\s+)?encontr|inv[aá]lid|no\s+existe|error|intente\s+nuevamente/i.test(
              texto,
            ),
          );

        if (error) throw new Error(error);
      }

      await page.waitForTimeout(500);
    }

    throw new Error(ultimoError);
  } catch (error) {
    if (process.env.EDEMSA_DEBUG === "1") {
      const carpeta = path.join(
        RAIZ_PROYECTO,
        "resultados",
        "diagnosticos_edemsa",
      );

      await fs.mkdir(carpeta, { recursive: true });

      const resumen = await leerResumen(page).catch(() => ({}));

      await fs
        .writeFile(
          path.join(carpeta, `NIC_${cuenta}.json`),
          JSON.stringify({ error: error.message, resumen }, null, 2),
        )
        .catch(() => {});
    }

    throw error;
  } finally {
    page.off("response", recibir);
    pendientes.clear();
  }
}

export function extraerNIC(cliente) {
  const claves = [
    "nicedemsa",
    "edemsanic",
    "edemsa",
    "nic",
    "nronic",
    "numeronic",
    "nnic",
    "nis",
    "luz",
    "cuentaedemsa",
    "suministro",
  ];
  let tieneColumnaNIC = false;
  for (const clave of claves)
    for (const [nombre, valor] of Object.entries(cliente)) {
      if (normalizar(nombre) !== clave) continue;
      tieneColumnaNIC = true;
      const nic = String(valor ?? "").trim();
      if (nic && !/^-+$/.test(nic)) return nic;
    }
  // Compatibilidad con planillas antiguas que solo tienen CUENTA.
  if (!tieneColumnaNIC)
    for (const [nombre, valor] of Object.entries(cliente)) {
      if (normalizar(nombre) === "cuenta") {
        const nic = String(valor ?? "").trim();
        if (nic && !/^-+$/.test(nic)) return nic;
      }
    }
  return "";
}

function cacheVigente(cache, opciones) {
  return cacheVigentePara(cache,opciones) && cache?.version === VERSION_CACHE &&
    ["CON DEUDA", "AL DÍA"].includes(cache.estado) && Number.isFinite(cache.deudaTotal) && cache.deudaTotal >= 0;
}

export async function procesarEdemsa(rutaArchivoEntrada, progreso = () => {}, opciones = {}) {
  const clientes = seleccionarReconsulta(seleccionarMuestra(await leerExcel(rutaArchivoEntrada), extraerNIC, opciones.limite), extraerNIC, opciones, "edemsa");
  const cache = (opciones.diagnostico ? {} : cargarCache("edemsa")) || {};
  const timeoutMs = Math.min(180000, Math.max(1000, Number(process.env.EDEMSA_TIMEOUT_MS) || 75000));
  const resultados = await procesarFilasCrawlee({
    clientes, progreso, opciones, ejecutar: opciones.motores?.edemsa === "playwright" ? consultarConPlaywright : undefined, servicio: "edemsa", url: URL_CONSULTA,
    concurrencia: opciones.concurrencias?.edemsa ?? Math.floor(CONCURRENCIA), reintentos: 1, timeoutMs,
    extraerCuenta: extraerNIC,
    validarCuenta: nic => otraPrestadora(nic,"edemsa") ? "NO CORRESPONDE: cuenta de otra prestadora." : /^\d+$/.test(nic) ? null : "NIC inválido: debe contener únicamente números.",
    desdeCache: nic => cacheVigente(cache[nic],opciones) ? { ...cache[nic], cantidadFacturas: cache[nic].facturas } : null,
    async consultar(page, nic, opciones) {
      page.setDefaultTimeout(15000);
      page.setDefaultNavigationTimeout(30000);
      const red = observarRendimientoRed(page,"edemsa",opciones);
      const cerrarRed=observarRedEdemsa(page,opciones);
      try {
        await instalarBloqueoEdemsa(page, red);
        const dato = await consultarNIC(page, nic, opciones);
        await medirCacheHttpEdemsa(page, red);
        return dato;
      } finally {red.cerrar(); await cerrarRed();}
    },
    alTerminar(nic, dato, error) {
      cache[nic] = error ? {
        estado: error.message.startsWith("NO CORRESPONDE:") ? "NO CORRESPONDE" : error.code === "SEGURIDAD" ? "ERROR SEGURIDAD" : "ERROR CONSULTA", deudaTotal: null, facturas: null,
        vencimientos: [], detalleFacturas: [], detalleVerificado: false, mensaje: error.message,
        fecha: new Date().toISOString(), version: VERSION_CACHE,
      } : { ...dato, facturas: dato.cantidadFacturas, version: VERSION_CACHE, fecha: new Date().toISOString() };
      // La caché se publica solo al finalizar el servicio.
    },
    construirFila(cliente, nic, dato, error, origen) {
      return {
        ...cliente, ESTADO_EDEMSA: error ? (error.message.startsWith("NO CORRESPONDE:") ? "NO CORRESPONDE" : error.code === "SEGURIDAD" ? "ERROR SEGURIDAD" : /^NIC inválido/.test(error.message) ? "NIC INVÁLIDO" : "ERROR CONSULTA") : dato.estado,
        TITULAR_EDEMSA: error ? "N/D" : dato.titular,
        DIRECCION_EDEMSA: error ? "N/D" : dato.direccion,
        DEUDA_TOTAL_EDEMSA: error ? "" : dato.deudaTotal,
        FACTURAS_PENDIENTES_EDEMSA: error ? "" : dato.cantidadFacturas,
        ORIGEN: origen, MENSAJE: error ? error.message : dato.mensaje || "",
      };
    },
  });
  const salida = path.join(RAIZ_PROYECTO, "resultados", "Deudas_EDEMSA_Actualizado.xlsx");
  const archivo = await guardarReporte(resultados, salida, opciones, "edemsa", guardarExcel, extraerNIC);
  if (!opciones.diagnostico) guardarEnCache("edemsa", cache);
  return archivo;
}
