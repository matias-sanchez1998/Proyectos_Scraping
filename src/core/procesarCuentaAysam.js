export function procesarCuenta(respuesta) {
    if (!respuesta || respuesta.code !== 0 || !respuesta.data) {
        return {
            estado: "ERROR",
            mensaje: respuesta?.error_message || "No se pudo obtener la información.",
        };
    }

    const data = respuesta.data;
    const cuenta = data.deuda;
    const datos = data.datosCuenta || {};
    let listado = cuenta?.facturas;
    let avisoEstado = "";
    if (!Array.isArray(listado)) {
        // Variante real de la API: sin facturas, con estado y saldo explícitos.
        const sinListado = cuenta && typeof cuenta === "object" && !Array.isArray(cuenta)
            && !Object.hasOwn(cuenta, "facturas")
            && Object.keys(cuenta).length === 1
            && typeof cuenta.urlInformeDeuda === "string"
            && cuenta.urlInformeDeuda.startsWith("section/download/informe-deuda/");
        const estadoTexto = typeof datos.resumenEstados === "string" ? datos.resumenEstados.trim() : "";
        const estadoSinDeuda = /^(?:Sin Deuda|<p class="boxwid_color_estado_ok">Sin Deuda<\/p>)$/i.test(estadoTexto);
        // Variante observada: aviso administrativo, sin saldo ni facturas pendientes.
        const avisoEmail = /^<p class="boxwid_color_estado_noinfo">•\s*EMAIL Aviso de Deuda<\/p>$/i.test(estadoTexto)
            && datos.isEstadoCorte === 0
            && datos.displayBtnEstadoCta === true
            && Array.isArray(datos.codigo) && datos.codigo.length === 1
            && datos.codigo[0]?.codigo === 12 && datos.codigo[0]?.tipo === 7
            && datos.displayBtnPlanPago === false
            && datos.showWidgetDeudaVencida === true;
        const sinDeuda = data.infoDeuda === false
            && (estadoSinDeuda || avisoEmail)
            && (datos.isEstadoCorte === undefined || datos.isEstadoCorte === 0)
            && datos.displayBtnPlanPago !== true
            && typeof datos.totalDeudaVencida === "string"
            && /^\$\s*0,00$/.test(datos.totalDeudaVencida.trim())
            && datos.tienePlanPago === false
            && datos.montoProxFactura === "--"
            && datos.fVencProxFactura === "--";
        if (!sinListado || !sinDeuda) return {estado:"ERROR",mensaje:"Respuesta sin listado de facturas verificable."};
        if (avisoEmail) avisoEstado = "EMAIL Aviso de Deuda (saldo informado $0,00)";
        listado = [];
    }
    if (listado.some(f=>!f || f.importe == null || f.importe === "" || !Number.isFinite(Number(f.importe)) || Number(f.importe)<0)) return {estado:"ERROR",mensaje:"Importe de factura inválido."};

    const facturas = listado.map((factura) => ({
        periodo: factura.periodo,
        cuota: factura.numberCuota,
        numeroFactura: factura.numero,
        importeHistorico: Number(factura.importeHistorico || 0),
        recargo: Number(factura.recargo || 0),
        importe: Number(factura.importe || 0),
        vencimiento: factura.fechaVencimiento || "",
        vencida: Number(factura.vencida || 0) === 1,
        estado: factura.estado || "",
        descripcion: factura.descripcion || "",
    }));

    const deudaTotal = facturas.reduce((total, factura) => total + factura.importe, 0);
    const deudaVencida = facturas.filter((factura) => factura.vencida).reduce((total, factura) => total + factura.importe, 0);
    const deudaNoVencida = facturas.filter((factura) => !factura.vencida).reduce((total, factura) => total + factura.importe, 0);

    return {
        estado: facturas.length > 0 ? "CON DEUDA" : "SIN DEUDA",
        ...(avisoEstado ? {avisoEstado} : {}),
        cuenta: data.numCuenta || "",
        titular: datos.titular || "",
        domicilio: datos.dirServicio || "",
        facturas,
        cantidadFacturas: facturas.length,
        deudaTotal,
        deudaVencida,
        deudaNoVencida,
        proximaFactura: datos.montoProxFactura || "",
        proximoVencimiento: datos.fVencProxFactura || "",
        tienePlanPago: datos.tienePlanPago || false,
    };
}

