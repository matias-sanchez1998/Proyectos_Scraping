// Adaptador de caché a la información que consume el panel.
function monto(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
function fechaISO(valor) {
  const s = String(valor || "").trim();
  const m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : s.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const d = new Date(iso + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}
export function resumirEdemsa(cache, hoy = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Argentina/Buenos_Aires", year: "numeric", month: "2-digit", day: "2-digit"
}).format(new Date())) {
  const base = { deuda: null, estado: "SIN CONSULTAR", detalle: "", vencimientos: [],
    detalleFacturas: [], titular: "", direccion: "", actualizado: null,
    deudaVencida: null, deudaNoVencida: null, cantidadComprobantes: null,
    cantidadCuotas: null, mensaje: "", datosPendientes: true };
  if (!cache) return base;
  base.actualizado = cache.fecha || null;
  base.titular = cache.titular || "";
  base.direccion = cache.direccion || "";
  base.mensaje = cache.mensaje || "";
  if (/ERROR|INV[ÁA]LIDO|NO CORRESPONDE/i.test(cache.estado || "")) {
    return { ...base, estado: cache.estado, mensaje: cache.mensaje || "No se pudo actualizar este NIC." };
  }
  const total = monto(cache.deudaTotal ?? cache.total);
  if (total === null) return { ...base, estado: "ERROR DATOS", mensaje: "El registro guardado no tiene un saldo válido." };
  const detalle = Array.isArray(cache.detalleFacturas) ? cache.detalleFacturas : [];
  const vencimientos = detalle.length ? detalle.map(f => ({
    fecha: f.fecha, monto: f.monto, numero: f.numero, cuota: f.cuota, periodo: f.periodo
  })) : Array.isArray(cache.vencimientos) ? cache.vencimientos : [];
  const cuotas = monto(cache.cantidadFacturas ?? cache.facturas) ?? (detalle.length || null);
  const comprobantes = monto(cache.cantidadComprobantes) ?? (detalle.length ? new Set(detalle.map(f => f.numero).filter(Boolean)).size : null);
  const leyenda = [comprobantes === null ? "" : `${comprobantes} factura${comprobantes === 1 ? "" : "s"}`,
    cuotas === null ? "" : `${cuotas} cuota${cuotas === 1 ? "" : "s"} pendiente${cuotas === 1 ? "" : "s"}`].filter(Boolean).join(" · ");
  let vencida = 0, aVencer = 0, fechasValidas = true, suma = 0;
  for (const v of vencimientos) {
    const fecha = fechaISO(typeof v === "string" ? v : v.fecha);
    const importe = monto(typeof v === "object" ? v.monto : null);
    if (!fecha || importe === null) { fechasValidas = false; continue; }
    const centavos = Math.round(importe * 100);suma += centavos;
    if (fecha < hoy) vencida += centavos;else aVencer += centavos;
  }
  const completo = cache.detalleVerificado !== false && fechasValidas && suma === Math.round(total * 100);
  const estado = total === 0 ? "AL DÍA" : completo ? (vencida > 0 ? "VENCIDA" : "A VENCER") : "CON DEUDA";
  return { ...base, deuda: total, estado, detalle: total === 0 ? "Sin cuotas pendientes" : leyenda,
    vencimientos, detalleFacturas: detalle, cantidadCuotas: cuotas, cantidadComprobantes: comprobantes,
    deudaVencida: completo ? vencida / 100 : null, deudaNoVencida: completo ? aVencer / 100 : null,
    datosPendientes: false,
    mensaje: cache.mensaje || (!completo && total > 0 ? "Saldo confirmado; detalle de vencimientos incompleto." : "") };
}
