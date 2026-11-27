import "dotenv/config"; // <-- Agrega esto en la línea 1
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import multer from "multer";
import fs from "fs";
import { randomUUID, createHash } from "node:crypto";
import { otraPrestadora, parametrosProduccion, esConexionLocal } from "./src/core/configuracionConsulta.js";
import { leerUltimaConsulta, guardarUltimaConsulta, borrarUltimaConsulta, contarReconsultables } from "./src/core/persistenciaReconsulta.js";
import { opcionesConsulta } from "./src/core/diagnostico.js";
import { ejecutarServicios } from "./src/core/ejecutarServicios.js";
import { procesarAysam } from "./src/scrapers/aysam.js";
import { procesarGuaymallen } from "./src/scrapers/guaymallen.js";
import { procesarEdemsa, extraerNIC } from "./src/scrapers/edemsa.js";
import { procesarEcogas } from "./src/scrapers/ecogas.js";
import { leerExcel, guardarExcel } from "./src/core/excel.js";
import ExcelJS from "exceljs";
import { rutaCache, cargarCache } from "./src/core/cache.js";
import { resumirEdemsa } from "./src/core/resumenEdemsa.js";
import htmlToDocx from "html-to-docx";
import rutasContratos from "./src/contratos.js"; //import Docxtemplater from "docxtemplater";
import formularioContratos from "./src/formularioContratos.js";
import gestionContratos from "./src/gestionContratos.js";
function mostrarConsumoRAM() {
  const memoria = process.memoryUsage();
  const formatoMB = (bytes) => (bytes / 1024 / 1024).toFixed(2) + " MB";

  console.log("\n--- CONSUMO DE MEMORIA ACTUAL ---");
  console.log(`RAM en uso (Heap Used): ${formatoMB(memoria.heapUsed)}`);
  console.log(`RAM total reservada (RSS): ${formatoMB(memoria.rss)}`);
  console.log("---------------------------------\n");
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

// Asegurarnos de que existan las carpetas necesarias
const dirs = [
  "data",
  "resultados",
  "public",
  "plantillas",
  "contratos_generados",
];
dirs.forEach((dir) => {
  const dirPath = path.join(__dirname, dir);
  if (!fs.existsSync(dirPath)) fs.mkdirSync(dirPath);
});

// Configurar Multer para guardar los Excels subidos en la carpeta "data"
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "data/");
  },
  filename: (req, file, cb) => {
    // Guardamos el archivo con su nombre original
    cb(null, `consulta-${randomUUID()}.xlsx`);
  },
});
const upload = multer({ storage: storage });
// ============================================================================
// API: PROGRESO Y CONTROL DE CACHÉ
// ============================================================================

// Variable global para que los scrapers actualicen su estado
global.progresoScraping = { porcentaje: 0, actual: 0, total: 0, activo: false, servicios: {} };
let consultaActiva = false;
let controladorConsulta = null;
const rutaUltimaConsulta=path.join(__dirname,"cache","ultima-consulta.json");
const rutaMaestroPersistencia=path.join(__dirname,"data","maestro.xlsx");
function huellaMaestro(){try{return createHash("sha256").update(fs.readFileSync(rutaMaestroPersistencia)).digest("hex");}catch{return null;}}
let ultimaConsulta=leerUltimaConsulta(rutaUltimaConsulta,huellaMaestro());
// Los diagnósticos de versiones anteriores nunca habilitan reconsultas de producción.
if (ultimaConsulta?.diagnostico) ultimaConsulta=null;
function reconsultablesActuales(){return ultimaConsulta?.huella===huellaMaestro()?contarReconsultables(ultimaConsulta):0;}
app.get("/api/reconsulta-disponible", (req,res)=>{res.set("Cache-Control","no-store");res.json({activo:consultaActiva,reconsultables:consultaActiva?0:reconsultablesActuales(),diagnostico:ultimaConsulta?.diagnostico??null,fecha:ultimaConsulta?.fecha??null});});
app.post("/api/cancelar-consulta", (req,res) => {
  if (!controladorConsulta) return res.status(409).json({exito:false,mensaje:"No hay consulta activa."});
  controladorConsulta.abort(new Error("Consulta cancelada por el usuario."));
  res.json({exito:true,mensaje:"Cancelando. Las operaciones en curso deben cerrarse."});
});

app.get("/api/progreso", (req, res) => {
  res.json({...global.progresoScraping, reconsultables:consultaActiva?0:reconsultablesActuales()});
});

app.post("/api/borrar-cache", express.json(), (req, res) => {
  if (consultaActiva) return res.status(409).json({ exito: false, mensaje: "Hay una consulta en curso. Esperá a que termine para limpiar la caché." });
  try {
    const { servicio } = req.body;
    const servicios =
      servicio === "todos"
        ? ["aysam", "guaymallen", "edemsa", "ecogas"]
        : [servicio];
    let borrados = 0;
    borrarUltimaConsulta(rutaUltimaConsulta); ultimaConsulta=null;

    servicios.forEach((srv) => {
      const ruta = rutaCache(srv);
      if (fs.existsSync(ruta)) {
        fs.unlinkSync(ruta); // Borra el archivo físicamente
        borrados++;
      }
    });

    res.json({
      exito: true,
      mensaje: `Caché limpiada exitosamente (${borrados} archivo/s borrados).`,
    });
  } catch (error) {
    console.error("Error al borrar caché:", error);
    res
      .status(500)
      .json({ exito: false, mensaje: "Error al intentar borrar la caché." });
  }
});
// Servir los archivos estáticos de la web
app.use(express.static(path.join(__dirname, "public")));
app.use(express.json({ limit: "3mb" }));
app.use("/api/contratos", rutasContratos);
app.use("/api/formulario-contratos", formularioContratos);
app.use(express.static("public"));
app.use("/api/gestion-contratos", gestionContratos);
// Ruta principal que recibe el formulario de la web
// ============================================================================
// API: EJECUCIÓN DE SCRAPERS
// ============================================================================

// ============================================================================
// API: EJECUCIÓN DE SCRAPERS CON DATA/MAESTRO.XLSX LOCAL
// ============================================================================

const procesadores = {
  aysam: procesarAysam, guaymallen: procesarGuaymallen,
  edemsa: procesarEdemsa, ecogas: procesarEcogas,
};

app.post("/api/consultar", upload.single("archivo"), async (req, res) => {
  const archivo = req.file;
  const limpiarTemporal = () => {
    if (archivo) try { fs.unlinkSync(archivo.path); } catch (e) { if (e.code !== "ENOENT") console.error(e.message); }
  };
  if (consultaActiva) {
    limpiarTemporal();
    return res.status(409).json({ exito: false, mensaje: "Ya hay una consulta en curso." });
  }
  consultaActiva = true;
  try {
    let opciones;
    const prueba = req.body.diagnostico === '1';
    if (prueba && !esConexionLocal(req.socket.remoteAddress)) return res.status(403).json({exito:false,mensaje:'Las pruebas de rendimiento solo están disponibles en el equipo servidor.'});
    if (prueba && req.body.reconsulta === '1') return res.status(400).json({exito:false,mensaje:'Una prueba no puede reconsultar resultados de producción.'});
    try { opciones = opcionesConsulta(prueba ? req.body : parametrosProduccion(req.body)); } catch(error) { return res.status(400).json({exito:false,mensaje:error.message}); }
    controladorConsulta = new AbortController();
    opciones.signal = controladorConsulta.signal;
    const { servicio } = req.body;
    let servicios = servicio === "todos" ? Object.keys(procesadores) : [servicio];
    if (servicios.some(s => !Object.hasOwn(procesadores, s))) {
      return res.status(400).json({ exito: false, mensaje: "Servicio no válido." });
    }
    const rutaExcel = archivo ? archivo.path : path.join(__dirname, "data", "maestro.xlsx");
    if (!fs.existsSync(rutaExcel)) return res.status(400).json({ exito: false, mensaje: 'No se encontró el archivo base en "data/maestro.xlsx".' });
    const huella = createHash("sha256").update(fs.readFileSync(rutaExcel)).digest("hex");
    const reconsulta = req.body.reconsulta === "1";
    if (reconsulta) {
      if (archivo || !ultimaConsulta || ultimaConsulta.huella !== huella) return res.status(409).json({exito:false,mensaje:"No hay una última consulta compatible con el maestro actual. Ejecutá una nueva consulta."});
      servicios = Object.keys(ultimaConsulta.registros).filter(s=>ultimaConsulta.registros[s].estadisticas.fallidas>0);
      if (!servicios.length) return res.status(400).json({exito:false,mensaje:"No hay errores reconsultables (las cuentas inválidas y verificaciones de seguridad requieren revisión manual)."});
      opciones.diagnostico=ultimaConsulta.diagnostico; opciones.limite=ultimaConsulta.limite; opciones.motores=ultimaConsulta.motores; opciones.capturas=opciones.diagnostico || opciones.capturas;
      opciones.previos=ultimaConsulta.registros;
      opciones.forzarActualizacion=true;
    }
    opciones.registros = {};
    const anterior=ultimaConsulta;
    if (!opciones.diagnostico) { borrarUltimaConsulta(rutaUltimaConsulta); ultimaConsulta=null; }
    const { resumen, resultados } = await ejecutarServicios(procesadores, servicios, rutaExcel, dato => { global.progresoScraping = dato; }, opciones);
    const fallidos = resultados.filter(r => r.status === "rejected");
    const cancelado = opciones.signal.aborted;
    if (!opciones.diagnostico && !cancelado && !fallidos.length && !archivo && huellaMaestro()===huella) {
      ultimaConsulta={huella,fecha:new Date().toISOString(),diagnostico:opciones.diagnostico,limite:opciones.limite,motores:opciones.motores,registros:{...(reconsulta?anterior.registros:{}),...opciones.registros}};
      try{guardarUltimaConsulta(rutaUltimaConsulta,ultimaConsulta);}catch{console.warn("No se pudo persistir la reconsulta; disponible solo hasta cerrar el servidor.");}
    }
    const reconsultables=ultimaConsulta ? Object.values(ultimaConsulta.registros).reduce((n,s)=>n+s.estadisticas.fallidas,0) : 0;
    global.progresoScraping.reconsultables=reconsultables;
    const metricas={servicios:resumen.servicios,recursos:resumen.recursos,navegador:resumen.navegador,motores:opciones.motores,concurrencias:opciones.concurrencias,cacheVigencia:opciones.cacheVigencia,forzarActualizacion:opciones.forzarActualizacion,reconsulta,cancelado};
    console.log("[Métricas]", JSON.stringify(metricas));
    if (opciones.diagnostico) try {const carpeta=path.join(__dirname,"resultados","diagnosticos",opciones.id);fs.mkdirSync(carpeta,{recursive:true});fs.writeFileSync(path.join(carpeta,"metricas.json"),JSON.stringify(metricas,null,2));} catch(e){console.warn("No se pudieron guardar las métricas:",e.message);}
    const advertencias = cancelado || fallidos.length > 0 || Object.values(resumen.servicios).some(s => s.errores > 0);
    const mensaje = (opciones.diagnostico ? "DIAGNÓSTICO (sin actualizar datos habituales) · " : "") + (cancelado ? "CANCELADO · " : "") + resultados.map(r => {
      const estado = resumen.servicios[r.servicio];
      return `${r.servicio.toUpperCase()}: ${r.status === "rejected" ? "error (" + r.reason.message + ")" : "finalizado" + (estado.errores ? " (" + estado.errores + " filas con error)" : "")}`;
    }).join(" · ");
    return res.status(!cancelado && fallidos.length === resultados.length ? 500 : 200).json({
      exito: fallidos.length < resultados.length || cancelado, mensaje, advertencias, cancelado, diagnostico: opciones.diagnostico,
      carpetaDiagnostico: opciones.diagnostico ? `resultados/diagnosticos/${opciones.id}` : null,
      archivo: servicio === "todos" ? (opciones.diagnostico ? "Diagnóstico" : "Resumen actualizado") : resultados[0].value,
      servicios: resumen.servicios, recursos:resumen.recursos, navegador:resumen.navegador, concurrencias:opciones.concurrencias, reconsultables,
    });
  } catch (error) {
    console.error("Error en /api/consultar:", error);
    res.status(500).json({ exito: false, mensaje: error.message });
  } finally {
    limpiarTemporal();
    consultaActiva = false;
    controladorConsulta = null;
  }
});

app.get("/api/resumen-general", async (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    const rutaMaestro = path.join(__dirname, "data", "maestro.xlsx");

    if (!fs.existsSync(rutaMaestro)) {
      return res.json({
        exito: true,
        inquilinos: [],
        kpis: { totalDeuda: 0, conDeuda: 0, alDia: 0 },
      });
    }

    const filas = await leerExcel(rutaMaestro);

    const leerCache = servicio => cargarCache(servicio);

    // NUEVO: Obtener cuándo se modificó cada caché por última vez
    const obtenerFechaModificacion = (servicio) => {
      const ruta = rutaCache(servicio);
      if (fs.existsSync(ruta)) {
        return fs.statSync(ruta).mtime.toISOString();
      }
      return null;
    };

    const ultimasActualizaciones = {
      aysam: obtenerFechaModificacion("aysam"),
      guaymallen: obtenerFechaModificacion("guaymallen"),
      edemsa: obtenerFechaModificacion("edemsa"),
      ecogas: obtenerFechaModificacion("ecogas"),
    };

    const caches = {
      aysam: leerCache("aysam"),
      guaymallen: leerCache("guaymallen"),
      edemsa: leerCache("edemsa"),
      ecogas: leerCache("ecogas"),
    };

    const usoCuentas = {
      aysam: new Map(),
      guaymallen: new Map(),
      edemsa: new Map(),
      ecogas: new Map(),
    };
    const registrarUso = (servicio, cuenta, idFila) => {
      if (!cuenta) return;
      if (!usoCuentas[servicio].has(cuenta))
        usoCuentas[servicio].set(cuenta, new Set());
      usoCuentas[servicio].get(cuenta).add(idFila);
    };

    const obtenerInq = (f) =>
      f.INQUILINO ||
      f.INQUILINOS ||
      f.Inquilino ||
      f.Inquilinos ||
      f.inquilino ||
      f.inquilinos ||
      "";
    const obtenerProp = (f) =>
      f.PROPIETARIO ||
      f.PROPIETARIOS ||
      f.Propietario ||
      f.Propietarios ||
      f.propietario ||
      f.propietarios ||
      "";

    // BUSCADOR ESTRICTO: Ignora columnas basura para no cruzar datos
    const buscarCuentaEstricta = (fila, palabrasClave) => {
      for (const [key, value] of Object.entries(fila)) {
        if (value === undefined || value === null) continue;
        const k = key.trim().toUpperCase();

        // Ignorar columnas de texto generadas previamente
        if (
          k.includes("ESTADO") ||
          k.includes("TITULAR") ||
          k.includes("DOMICILIO") ||
          k.includes("DEUDA") ||
          k.includes("CANTIDAD") ||
          k.includes("MENSAJE")
        ) {
          continue;
        }

        const coincide = palabrasClave.some((p) => k.includes(p));
        if (
          coincide &&
          String(value).trim() !== "" &&
          String(value).trim() !== "----------"
        ) {
          return String(value).trim();
        }
      }
      return "";
    };

    // FUNCIÓN MEJORADA: Determina si alguna factura ya superó la fecha de hoy
    const determinarEstadoDeuda = (deuda, vencimientos) => {
      if (deuda === 0) return "AL DÍA";
      if (!vencimientos || vencimientos.length === 0) return "CON DEUDA";

      const hoy = new Date();
      hoy.setHours(0, 0, 0, 0);

      let estaVencida = false;
      for (const item of vencimientos) {
        if (!item) continue;
        const vto = typeof item === "string" ? item : item.fecha;
        if (!vto) continue;

        let fechaVto;
        if (vto.includes("-") && vto.length >= 10 && vto.startsWith("20")) {
          const [anio, mes, dia] = vto.substring(0, 10).split("-");
          fechaVto = new Date(anio, mes - 1, dia);
        } else if (vto.includes("/")) {
          const [dia, mes, anio] = vto.split("/");
          fechaVto = new Date(anio, mes - 1, dia);
        }

        if (fechaVto && fechaVto < hoy) {
          estaVencida = true;
          break;
        }
      }
      return estaVencida ? "VENCIDA" : "A VENCER";
    };

    const listaInquilinos = [];

    // PROCESAR CADA FILA COMO UNA ENTIDAD ÚNICA (Por si hay inquilinos repetidos con 2 locales)
    filas.forEach((f, idx) => {
      const inq = obtenerInq(f);
      if (!inq) return;

      const item = {
        id: idx, // ID ÚNICO POR FILA
        inquilino: String(inq).trim().toUpperCase(),
        propietario: String(obtenerProp(f) || "N/D")
          .trim()
          .toUpperCase(),
        aysam: {
          deuda: 0,
          estado: "SIN CONSULTAR",
          cuenta: "",
          detalle: "",
          compartido: false,
          vencimientos: [],
        },
        guaymallen: {
          deuda: 0,
          estado: "SIN CONSULTAR",
          padron: "",
          detalle: "",
          compartido: false,
          vencimientos: [],
        },
        edemsa: {
          deuda: 0,
          estado: "SIN CONSULTAR",
          nic: "",
          detalle: "",
          compartido: false,
          vencimientos: [],
        },
        ecogas: {
          deuda: 0,
          estado: "SIN CONSULTAR",
          cuenta: "",
          detalle: "",
          compartido: false,
          vencimientos: [],
        },
        deudaTotal: 0,
      };

      // AYSAM
      const cAysam = buscarCuentaEstricta(f, ["AYSAM", "AGUA"]);
      if (cAysam) {
        item.aysam.cuenta = cAysam;
        registrarUso("aysam", cAysam, item.id);
        if (otraPrestadora(cAysam,"aysam")) {item.aysam.deuda=null;item.aysam.estado="NO CORRESPONDE";item.aysam.datosPendientes=true;item.aysam.detalle="Cuenta de otra prestadora";} else if (caches.aysam[cAysam]) {
          const d = caches.aysam[cAysam];
          if (!Number.isFinite(d.deudaTotal) || /ERROR|INV[ÁA]LIDO/.test(d.estado || "")) { item.aysam.deuda=null; item.aysam.estado=d.estado || "ERROR DATOS"; item.aysam.datosPendientes=true; item.aysam.detalle=d.mensaje||"Saldo no confirmado"; } else {
          item.aysam.deuda = d.deudaTotal;
          item.aysam.estado = determinarEstadoDeuda(
            item.aysam.deuda,
            d.vencimientos,
          );
          item.aysam.detalle = d.cantidadFacturas
            ? `${d.cantidadFacturas} facturas`
            : "";
          item.aysam.vencimientos = d.vencimientos || [];
          }
        }
      }

      // GUAYMALLEN
      const cGuay = buscarCuentaEstricta(f, [
        "MUNICIPALIDAD",
        "PADRON",
        "GUAYMALLEN",
      ]);
      if (cGuay) {
        item.guaymallen.padron = cGuay;
        registrarUso("guaymallen", cGuay, item.id);
        if (caches.guaymallen[cGuay]) {
          const d = caches.guaymallen[cGuay];
          if (!Number.isFinite(d.total) || /ERROR|INV[ÁA]LIDO/.test(d.estado || "")) { item.guaymallen.deuda=null; item.guaymallen.estado=d.estado || "ERROR DATOS"; item.guaymallen.datosPendientes=true; item.guaymallen.detalle=d.mensaje||"Saldo no confirmado"; } else {
          item.guaymallen.deuda = d.total;
          item.guaymallen.estado = determinarEstadoDeuda(
            item.guaymallen.deuda,
            d.vencimientos,
          );
          item.guaymallen.detalle = d.cantidadCuotas
            ? `${d.cantidadCuotas} cuotas`
            : "";
          item.guaymallen.vencimientos = d.vencimientos || [];
          }
        }
      }

      // EDEMSA: misma identificación de NIC que utiliza el scraper.
      const cEdemsa = extraerNIC(f);
      if (cEdemsa) {
        item.edemsa.nic = cEdemsa;
        registrarUso("edemsa", cEdemsa, item.id);
        Object.assign(item.edemsa, resumirEdemsa(otraPrestadora(cEdemsa,"edemsa") ? {estado:"NO CORRESPONDE",mensaje:"Cuenta de otra prestadora"}:caches.edemsa[cEdemsa]));
      }

      // ECOGAS
      const cEcogas = buscarCuentaEstricta(f, ["ECOGAS", "CLIENTE", "GAS"]);
      if (cEcogas) {
        item.ecogas.cuenta = cEcogas;
        registrarUso("ecogas", cEcogas, item.id);
        if (caches.ecogas[cEcogas]) {
          const d = caches.ecogas[cEcogas];
          if (!Number.isFinite(d.total) || d.estado === "ERROR CONSULTA" || (d.total===0 && d.ceroConfirmado!==true)) {
            item.ecogas.deuda=null; item.ecogas.datosPendientes=true;
            item.ecogas.estado = "ERROR CONSULTA";
            item.ecogas.detalle = d.mensaje || "Consulta fallida";
          } else {
            item.ecogas.deuda = Number(d.deudaTotal || d.total || 0);
            item.ecogas.estado = determinarEstadoDeuda(item.ecogas.deuda, d.vencimientos);
            item.ecogas.detalle = d.cantidad ? `${d.cantidad} comprobantes` : "";
            item.ecogas.vencimientos = d.vencimientos || [];
          }
        }
      }

      listaInquilinos.push(item);
    });

    let sumaGlobalDeuda = 0;
    let conDeudaCount = 0;
    let alDiaCount = 0;
    let sinConfirmarCount = 0;
    const deudasSumadas = {
      aysam: new Set(),
      guaymallen: new Set(),
      edemsa: new Set(),
      ecogas: new Set(),
    };

    // Segunda pasada: Marcar compartidos y sumar KPIs
    listaInquilinos.forEach((item) => {
      item.aysam.compartido =
        item.aysam.cuenta && usoCuentas.aysam.get(item.aysam.cuenta)?.size > 1;
      item.guaymallen.compartido =
        item.guaymallen.padron &&
        usoCuentas.guaymallen.get(item.guaymallen.padron)?.size > 1;
      item.edemsa.compartido =
        item.edemsa.nic && usoCuentas.edemsa.get(item.edemsa.nic)?.size > 1;
      item.ecogas.compartido =
        item.ecogas.cuenta &&
        usoCuentas.ecogas.get(item.ecogas.cuenta)?.size > 1;

      item.deudaTotal =
        item.aysam.deuda +
        item.guaymallen.deuda +
        item.edemsa.deuda +
        item.ecogas.deuda;

      if (item.aysam.cuenta && !deudasSumadas.aysam.has(item.aysam.cuenta)) {
        sumaGlobalDeuda += item.aysam.deuda;
        deudasSumadas.aysam.add(item.aysam.cuenta);
      }
      if (
        item.guaymallen.padron &&
        !deudasSumadas.guaymallen.has(item.guaymallen.padron)
      ) {
        sumaGlobalDeuda += item.guaymallen.deuda;
        deudasSumadas.guaymallen.add(item.guaymallen.padron);
      }
      if (item.edemsa.nic && !deudasSumadas.edemsa.has(item.edemsa.nic)) {
        sumaGlobalDeuda += item.edemsa.deuda;
        deudasSumadas.edemsa.add(item.edemsa.nic);
      }
      if (item.ecogas.cuenta && !deudasSumadas.ecogas.has(item.ecogas.cuenta)) {
        sumaGlobalDeuda += item.ecogas.deuda;
        deudasSumadas.ecogas.add(item.ecogas.cuenta);
      }

      item.datosPendientes = [item.aysam, item.guaymallen, item.edemsa, item.ecogas]
        .some(s => (s.cuenta || s.nic || s.padron) &&
          (s.datosPendientes || s.estado === "SIN CONSULTAR" || /ERROR|INV[ÁA]LIDO/.test(s.estado)));
      if (item.datosPendientes) sinConfirmarCount++;
      if (item.deudaTotal > 0) conDeudaCount++;
      else if (!item.datosPendientes) alDiaCount++;
    });

    listaInquilinos.sort((a, b) => b.deudaTotal - a.deudaTotal);

    res.json({
      exito: true,
      inquilinos: listaInquilinos,
      actualizaciones: ultimasActualizaciones, // <-- NUEVO
      kpis: {
        totalDeuda: sumaGlobalDeuda,
        conDeuda: conDeudaCount,
        alDia: alDiaCount,
        totalInquilinos: listaInquilinos.length,
        sinConfirmar: sinConfirmarCount,
      },
    });
  } catch (error) {
    console.error("Error generando resumen desde caché:", error);
    res.status(500).json({ exito: false, mensaje: error.message });
  }
});
// Ruta para descargar cualquier archivo Excel generado
app.get("/api/descargar/:archivo", (req, res) => {
  const nombreArchivo = req.params.archivo;
  const ruta = path.join(__dirname, "resultados", nombreArchivo);
  if (fs.existsSync(ruta)) {
    res.download(ruta);
  } else {
    res.status(404).send("Archivo no encontrado.");
  }
});
const PUERTO = process.env.PORT || 3000;
// ============================================================================
// API: DESCARGAR REPORTE EXCEL CONSOLIDADO
// ============================================================================
app.get("/api/descargar-excel", async (req, res) => {
  try {
    // Hacemos una petición interna a nuestra propia API para reutilizar la lógica
    const respuesta = await fetch("http://127.0.0.1:3000/api/resumen-general");
    const data = await respuesta.json();

    if (!data.exito) throw new Error("Error al obtener datos internos");

    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Resumen de Deudas");

    // Definir las columnas
    sheet.columns = [
      { header: "INQUILINO", key: "inq", width: 35 },
      { header: "PROPIETARIO", key: "prop", width: 35 },
      { header: "DEUDA AYSAM", key: "aysam", width: 18 },
      { header: "DEUDA GUAYMALLÉN", key: "guaymallen", width: 22 },
      { header: "DEUDA EDEMSA", key: "edemsa", width: 18 },
      { header: "DEUDA ECOGAS", key: "ecogas", width: 18 },
      { header: "DEUDA TOTAL", key: "total", width: 20 },
    ];

    // Diseño de la cabecera (Azul oscuro con letras blancas)
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E3C72" },
    };

    // Formato de moneda para las columnas numéricas
    const formatoMoneda = '"$"#,##0.00;[Red]\-"$"#,##0.00';
    ["C", "D", "E", "F", "G"].forEach((col) => {
      sheet.getColumn(col).numFmt = formatoMoneda;
    });

    // Llenar los datos
    data.inquilinos.forEach((item) => {
      sheet.addRow({
        inq: item.inquilino,
        prop: item.propietario,
        aysam: item.aysam.deuda,
        guaymallen: item.guaymallen.deuda,
        edemsa: item.edemsa.deuda,
        ecogas: item.ecogas.deuda,
        total: item.deudaTotal,
      });
    });

    // Enviar el archivo al navegador
    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="Reporte_Deudas_Consolidado.xlsx"',
    );

    await workbook.xlsx.write(res);
    res.end();
  } catch (error) {
    console.error("Error generando Excel:", error);
    res.status(500).send("Error generando el archivo Excel.");
  }
});

app.get("/api/estado-servidor", (req, res) => {
  const memoria = process.memoryUsage();
  res.json({
    heapUsado: (memoria.heapUsed / 1024 / 1024).toFixed(2) + " MB",
    ramTotalAsignada: (memoria.rss / 1024 / 1024).toFixed(2) + " MB",
    tiempoActivo: Math.round(process.uptime()) + " segundos",
  });
});

app.post("/api/contratos/descargar", async (req, res) => {
  try {
    const { html } = req.body;

    // Convertimos el HTML de la vista previa a un buffer de documento Word
    const fileBuffer = await htmlToDocx(html, null, {
      table: { row: { cantSplit: true } },
      footer: true,
      pageNumber: true,
    });

    res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    res.setHeader("Content-Disposition", "attachment; filename=Contrato.docx");
    res.send(fileBuffer);
  } catch (error) {
    console.error("Error al generar el contrato:", error);
    res.status(500).send("Error generando el documento");
  }
});
app.listen(PUERTO, "0.0.0.0", () => {
  console.log(
    `🚀 Servidor unificado corriendo en red local en el puerto ${PUERTO}`,
  );
});
