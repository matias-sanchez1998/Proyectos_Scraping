// El reintento utiliza la última ejecución completa, con el mismo maestro.
const campos={aysam:'ESTADO_AYSAM',guaymallen:'ESTADO_MUNI',edemsa:'ESTADO_EDEMSA',ecogas:'ESTADO_ECOGAS'};
const saldos={aysam:'DEUDA_TOTAL',guaymallen:'DEUDA_TOTAL_MUNI',edemsa:'DEUDA_TOTAL_EDEMSA',ecogas:'DEUDA_TOTAL_ECOGAS'};
export function clasificarFila(fila,servicio) {
  const estado=String(fila[campos[servicio]] || '');
  if (estado === "NO CORRESPONDE") return "noCorresponde";
  if (/INV[ÁA]LIDO/i.test(estado) || /NIC inv[aá]lido|formato de cuenta inv[aá]lido/i.test(fila.MENSAJE||'')) return 'invalida';
  if (/SEGURIDAD/i.test(estado)) return 'revision';
  const saldo=fila[saldos[servicio]];
  if (/ERROR/i.test(estado) || !['CON DEUDA','AL DÍA','SIN DEUDA'].includes(estado) || saldo === '' || saldo == null || !Number.isFinite(Number(saldo)) || Number(saldo)<0) return 'error';
  return 'exitosa';
}
export function seleccionarReconsulta(clientes, extraer, opciones, servicio) {
  const previo=opciones.previos?.[servicio];
  if (!previo) return clientes;
  const pendientes=new Set(previo.filas.filter(f=>clasificarFila(f,servicio)==='error').map(extraer));
  return clientes.filter(f=>pendientes.has(extraer(f)));
}
export function combinarReconsulta(filas, extraer, previo, servicio) {
  if (!previo) return filas;
  const nuevas=new Map();
  for(const f of filas){const c=extraer(f); if(!nuevas.has(c)) nuevas.set(c,[]); nuevas.get(c).push(f);}
  const combinado=previo.filas.map(f=>{
    const c=extraer(f); if(!nuevas.has(c)) return f;
    const nueva=nuevas.get(c).shift(); if(!nueva) throw new Error('La muestra cambió durante la reconsulta.'); return nueva;
  });
  if([...nuevas.values()].some(f=>f.length)) throw new Error('La muestra cambió durante la reconsulta.');
  return combinado;
}
export function resumenFilas(filas,extraer,servicio) {
  const cuentas=new Map();
  for(const fila of filas){const c=extraer(fila); if(!c)continue;const estado=clasificarFila(fila,servicio); const previo=cuentas.get(c); if(!previo||previo==='exitosa') cuentas.set(c,estado);}
  const r={cuentas:cuentas.size,exitosas:0,fallidas:0,invalidas:0,revision:0,noCorresponde:0};
  const claves={exitosa:'exitosas',error:'fallidas',invalida:'invalidas',revision:'revision',noCorresponde:'noCorresponde'};
  for(const estado of cuentas.values()) r[claves[estado]]++;
  return r;
}
