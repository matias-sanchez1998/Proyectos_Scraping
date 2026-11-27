import test from 'node:test';
import assert from 'node:assert/strict';
import { ejecutarServicios } from '../src/core/ejecutarServicios.js';
import { procesarFilasCrawlee } from '../src/core/crawleeConsultas.js';

test('las cuatro prestadoras empiezan antes de que termine cualquiera, y una falla no cancela las restantes', async () => {
  const nombres = ['aysam', 'guaymallen', 'edemsa', 'ecogas'];
  const iniciadas = [];
  let liberar;
  const barrera = new Promise(resolve => { liberar = resolve; });
  const eventos = [];
  const procesadores = Object.fromEntries(nombres.map(nombre => [nombre, async (ruta, progreso) => {
    assert.equal(ruta, 'maestro.xlsx');
    iniciadas.push(nombre);
    progreso(0, 2, 0);
    await barrera;
    if (nombre === 'ecogas') throw new Error('fallo de prueba');
    progreso(1, 2, 0);
    progreso(2, 2, nombre === 'edemsa' ? 1 : 0);
    return `${nombre}.xlsx`;
  }]));
  const ejecucion = ejecutarServicios(procesadores, nombres, 'maestro.xlsx', estado => eventos.push(estado));
  assert.deepEqual(iniciadas, nombres);
  liberar();
  const { resumen, resultados } = await ejecucion;
  assert.equal(resultados.filter(r => r.status === 'fulfilled').length, 3);
  assert.equal(resumen.servicios.ecogas.estado, 'error');
  assert.equal(resumen.servicios.edemsa.estado, 'con advertencias');
  assert.equal(resumen.servicios.aysam.porcentaje, 100);
  assert.equal(resumen.porcentaje, 75);
  assert.equal(resumen.activo, false);
  assert.equal(eventos[0].porcentaje, 0);
  assert.equal(eventos.at(-1).activo, false);
});

test('consulta individual y Excel vacío terminan correctamente', async () => {
  const { resumen } = await ejecutarServicios({ edemsa: async (_, p) => { p(0, 0); return 'vacío.xlsx'; } }, ['edemsa'], 'maestro.xlsx');
  assert.equal(resumen.porcentaje, 100);
  assert.equal(resumen.total, 0);
  assert.deepEqual(Object.keys(resumen.servicios), ['edemsa']);
});

test('Crawlee recibe cuentas únicas sin caché, conserva las filas, omite vacías y cuenta errores', async () => {
  const clientes = [{ id: 1, cuenta: 'A' }, { id: 2, cuenta: 'B' }, { id: 3, cuenta: 'A' }, { id: 4, cuenta: '' }, { id: 5, cuenta: 'C' }];
  const eventos = [], guardados = [];
  const filas = await procesarFilasCrawlee({
    clientes, extraerCuenta: c => c.cuenta,
    desdeCache: cuenta => cuenta === 'B' ? { saldo: 20 } : null,
    consultar: async () => {},
    alTerminar: (cuenta, dato, error) => guardados.push({ cuenta, dato, error }),
    construirFila: (c, cuenta, dato, error, origen) => ({ ...c, saldo: dato?.saldo ?? null, origen }),
    progreso: (...p) => eventos.push(p),
    ejecutar: async ({ cuentas, terminar }) => {
      assert.deepEqual(cuentas, ['A', 'C']);
      terminar('C', null, new Error('fallo'));
      terminar('A', { saldo: 10 }, null);
    },
  });
  assert.deepEqual(filas.map(f => f.id), [1, 2, 3, 5]);
  assert.deepEqual(filas.map(f => f.origen), ['EN VIVO', 'CACHE', 'EN VIVO', 'ERROR']);
  assert.deepEqual(filas.map(f => f.saldo), [10, 20, 10, null]);
  assert.equal(guardados.length, 2);
  assert.deepEqual(eventos.at(-1), [5, 5, 1]);
});

test('sin cuentas pendientes no se inicia un navegador ni se necesita instalar Crawlee', async () => {
  const filas = await procesarFilasCrawlee({ clientes: [{ cuenta: 'A' }], extraerCuenta: c => c.cuenta, desdeCache: () => ({ saldo: 0 }), construirFila: (_, __, dato) => dato, consultar: () => { throw new Error('no debe consultar'); }, alTerminar: () => {} });
  assert.deepEqual(filas, [{ saldo: 0 }]);
});

import { seleccionarMuestra, opcionesConsulta, guardarReporte } from '../src/core/diagnostico.js';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('muestra estable de cuentas únicas, con todas las filas compartidas', () => {
  const filas = ['', 'A','B','A','C','B','-'].map(cuenta => ({cuenta}));
  assert.deepEqual(seleccionarMuestra(filas, f=>f.cuenta, 2).map(f=>f.cuenta), ['A','B','A','B']);
  assert.equal(seleccionarMuestra(filas, f=>f.cuenta, 0), filas);
  assert.throws(()=>opcionesConsulta({diagnostico:'1',limite:'100'}));
  assert.throws(()=>opcionesConsulta({motorEdemsa:'otro'}));
  assert.equal(opcionesConsulta({diagnostico:'1',motorEdemsa:'playwright'}).limite,5);
});
test('NIC inválido se registra sin entrar en la cola', async () => {
  const filas = await procesarFilasCrawlee({clientes:[{cuenta:'ABC'},{cuenta:'123'}], extraerCuenta:c=>c.cuenta, validarCuenta:c=>/^\d+$/.test(c)?null:'NIC inválido', desdeCache:()=>null, construirFila:(c,_,d,e)=>({ ...c, error:e?.message }), consultar:()=>{}, alTerminar:()=>{}, ejecutar:async ({cuentas,terminar})=>{assert.deepEqual(cuentas,['123']); terminar('123',{},null);}});
  assert.equal(filas[0].error,'NIC inválido');
  assert.equal(filas[1].error,undefined);
});
test('cola incompleta no devuelve un reporte parcial', async () => {
  await assert.rejects(procesarFilasCrawlee({clientes:[{cuenta:'123'}],extraerCuenta:c=>c.cuenta,desdeCache:()=>null,construirFila:()=>({}),consultar:()=>{},alTerminar:()=>{},ejecutar:async()=>{}}),/incompleta/);
});
test('cancelar durante la escritura conserva el Excel anterior', async () => {
  const dir = await mkdtemp(path.join(tmpdir(),'reporte-'));
  const destino = path.join(dir,'reporte.xlsx');
  const c = new AbortController();
  try {
    await writeFile(destino,'original');
    await assert.rejects(guardarReporte([],destino,{signal:c.signal},'edemsa',async (_,ruta)=>{await writeFile(ruta,'parcial'); c.abort(new Error('cancelado'));}),/cancelado/);
    assert.equal(await readFile(destino,'utf8'),'original');
  } finally {await rm(dir,{recursive:true,force:true});}
});
test('coordinador mantiene porcentaje real al cancelar', async () => {
  const c=new AbortController();
  const {resumen}=await ejecutarServicios({edemsa:async (_,p,o)=>{p(1,5);c.abort();o.signal.throwIfAborted();}},['edemsa'],'x',()=>{},{signal:c.signal});
  assert.equal(resumen.servicios.edemsa.estado,'cancelado');
  assert.equal(resumen.porcentaje,20);
});

import { ecogasSinDeuda, verificacionSeguridad, errorSeguridad, errorPermanente, cuentaAysamValida } from '../src/core/estadosConsulta.js';
import { seleccionarReconsulta, combinarReconsulta, resumenFilas } from '../src/core/reconsulta.js';
import { monitorRecursos } from '../src/core/metricasConsulta.js';

test('Ecogas confirma saldo cero únicamente con los dos mensajes observados y sin facturas',()=>{
  const texto='PANEL DE CONTROL\nESTADO DE CUENTA\n$ 0,00\nsin deuda\nCOMPROBANTES ADEUDADOS\n¡Estás al día! No tienes deuda.';
  assert.equal(ecogasSinDeuda(texto,null),true);
  assert.equal(ecogasSinDeuda(texto,[]),true);
  assert.equal(ecogasSinDeuda(texto,[['Factura','100']]),false);
  assert.equal(ecogasSinDeuda('Sin deuda',null),false);
  assert.equal(ecogasSinDeuda('ESTADO DE CUENTA $ 100,00 sin deuda ¡Estás al día! No tienes deuda.',null),false);
  assert.equal(ecogasSinDeuda('Error de conexión',[]),false);
});
test('verificación de seguridad requiere revisión y no reintento automático',()=>{
  assert.equal(verificacionSeguridad('Performing security verification\nVerify you are human'),true);
  assert.equal(verificacionSeguridad('Ingresa tu NIC'),false);
  assert.equal(errorPermanente(errorSeguridad()),true);
  assert.equal(errorPermanente(new Error('Timeout')),false);
});
test('formato AYSAM exige cuatro segmentos numéricos',()=>{
  assert.equal(cuentaAysamValida('059-1234567-000-1'),true);
  assert.equal(cuentaAysamValida('059-ABC-000-1'),false);
  assert.equal(cuentaAysamValida('059-1234567-1'),false);
});
test('reconsulta solo errores recuperables y conserva todas las filas compartidas y los datos anteriores',()=>{
  const f=(cuenta,estado,saldo,id)=>({cuenta,ESTADO_EDEMSA:estado,DEUDA_TOTAL_EDEMSA:saldo,id});
  const previo={filas:[f('A','CON DEUDA',100,1),f('B','ERROR CONSULTA','',2),f('B','ERROR CONSULTA','',3),f('C','NIC INVÁLIDO','',4),f('D','ERROR SEGURIDAD','',5)]};
  const extraer=f=>f.cuenta;
  assert.deepEqual(resumenFilas(previo.filas,extraer,'edemsa'),{cuentas:4,exitosas:1,fallidas:1,invalidas:1,revision:1,noCorresponde:0});
  const elegidas=seleccionarReconsulta(previo.filas,extraer,{previos:{edemsa:previo}},'edemsa');
  assert.deepEqual(elegidas.map(f=>f.id),[2,3]);
  const nuevas=[f('B','AL DÍA',0,2),f('B','AL DÍA',0,3)];
  const combinadas=combinarReconsulta(nuevas,extraer,previo,'edemsa');
  assert.deepEqual(combinadas.map(f=>f.DEUDA_TOTAL_EDEMSA),[100,0,0,'','']);
  assert.throws(()=>combinarReconsulta(nuevas.slice(0,1),extraer,previo,'edemsa'),/muestra cambió/);
});
test('monitor de recursos devuelve muestras y memoria del proceso y sistema',()=>{
  const r=monitorRecursos().cerrar();
  assert.ok(r.muestras>=2);assert.ok(r.picoRamNodeMB>0);assert.ok(r.ramTotalMB>=r.picoRamSistemaMB);
});

import { configuracionConsulta, cacheVigentePara, otraPrestadora, parametrosProduccion, esConexionLocal } from '../src/core/configuracionConsulta.js';
import { leerUltimaConsulta, guardarUltimaConsulta, borrarUltimaConsulta, contarReconsultables } from '../src/core/persistenciaReconsulta.js';
import { esquemaRespuesta, observarRedEdemsa } from '../src/core/diagnosticoRed.js';
import { estadisticaMuestras } from '../src/core/metricasConsulta.js';
import { EventEmitter } from 'node:events';
import { readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

test('configuración limita concurrencias; la caché no tiene vencimiento',()=>{
  assert.deepEqual(configuracionConsulta().concurrencias,{edemsa:1,ecogas:2});
  for(const b of [{concurrenciaEdemsa:'4'},{concurrenciaEcogas:'4'}])assert.throws(()=>configuracionConsulta(b),/fuera de rango/);
  for(const valor of [undefined,'0','6','168','169','-1','NaN']) {
    assert.equal(configuracionConsulta({cacheHoras:valor}).cacheVigencia,'ilimitada');
    assert.equal(opcionesConsulta(parametrosProduccion({}, {SCRAPING_CACHE_HORAS:valor})).cacheVigencia,'ilimitada');
  }
  const ahora=Date.now();
  for(const edad of [0,3600000,168*3600000,365*24*3600000,10*365*24*3600000]) {
    const c={fecha:new Date(ahora-edad).toISOString()};
    assert.equal(cacheVigentePara(c,{},ahora),true);
    assert.equal(cacheVigentePara(c,{cacheHoras:0},ahora),true);
    for(const o of [{diagnostico:true},{previos:{}},{forzarActualizacion:true}])assert.equal(cacheVigentePara(c,o,ahora),false);
  }
  for(const c of [undefined,{}, {fecha:null},{fecha:'no válida'},{fecha:new Date(ahora+1000).toISOString()}])assert.equal(cacheVigentePara(c,{},ahora),false);
});
test('solo cooperativas explícitas se clasifican como no corresponde y no son reconsultables',()=>{
  assert.equal(otraPrestadora('1955 Corralcoop','aysam'),true);
  assert.equal(otraPrestadora('25002004 coop gc','edemsa'),true);
  assert.equal(otraPrestadora('abc123','edemsa'),false);
  assert.equal(otraPrestadora('25002004','edemsa'),false);
  const fila={cuenta:'A',ESTADO_AYSAM:'NO CORRESPONDE',DEUDA_TOTAL:''};const extraer=f=>f.cuenta;
  const estadisticas=resumenFilas([fila],extraer,'aysam');assert.equal(estadisticas.noCorresponde,1);assert.equal(estadisticas.fallidas,0);
  assert.deepEqual(seleccionarReconsulta([fila],extraer,{previos:{aysam:{filas:[fila]}}},'aysam'),[]);
});
test('snapshot persiste y solo se recupera con huella compatible; borrado y JSON inválido seguros',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'reconsulta-v4-')), archivo=path.join(dir,'estado.json');
  const huella='a'.repeat(64), datos={huella,diagnostico:true,limite:5,motores:{edemsa:'crawlee',ecogas:'crawlee'},registros:{aysam:{filas:[{ESTADO_AYSAM:'ERROR'}],estadisticas:{fallidas:1}}}};
  try{guardarUltimaConsulta(archivo,datos);const recuperado=leerUltimaConsulta(archivo,huella);assert.equal(contarReconsultables(recuperado),1);assert.equal(recuperado.diagnostico,true);assert.equal(leerUltimaConsulta(archivo,'b'.repeat(64)),null);borrarUltimaConsulta(archivo);assert.equal(leerUltimaConsulta(archivo,huella),null);await writeFile(archivo,'{');assert.equal(leerUltimaConsulta(archivo,huella),null);}finally{await rm(dir,{recursive:true,force:true});}
});
test('estructura AYSAM no incluye valores, textos ni claves desconocidas',()=>{
  const esquema=esquemaRespuesta({code:0,data:{datosCuenta:{titular:'NOMBRE_PRIVADO',dirServicio:'DOMICILIO_PRIVADO'},deuda:{facturas:[{importe:1234,numero:'CUENTA_PRIVADA'}]},'CLAVE_PRIVADA':'valor'}});
  const texto=JSON.stringify(esquema);assert.ok(!/PRIVADO|1234|valor/.test(texto));assert.equal(esquema.campos.data.campos.deuda.campos.facturas.cantidad,1);
});
test('red EDEMSA registra metadatos acotados, no URLs, parámetros ni mensajes privados',async()=>{
  const id=randomUUID(), carpeta=path.join(process.cwd(),'resultados','diagnosticos',id);
  const page=new EventEmitter();const cerrar=observarRedEdemsa(page,{diagnostico:true,id});
  const req={url:()=> 'https://oficinavirtual.edemsa.com/api/CUENTA_PRIVADA?token=SECRETO',method:()=> 'POST',resourceType:()=> 'xhr',failure:()=>({errorText:'net::ERR_TIMED_OUT'})};
  try{page.emit('request',req);page.emit('response',{request:()=>req,status:()=>503});page.emit('requestfailed',req);page.emit('pageerror',new TypeError('SECRETO'));page.emit('console',{type:()=> 'error',text:()=> 'SECRETO'});await cerrar();assert.equal(page.listenerCount('response'),0);const archivos=await readdir(path.join(carpeta,'edemsa'));const texto=await readFile(path.join(carpeta,'edemsa',archivos[0]),'utf8');assert.ok(!/SECRETO|CUENTA_PRIVADA|https:/.test(texto));const d=JSON.parse(texto);assert.equal(d.eventos[0].status,503);assert.equal(d.eventos[1].codigo,'net::ERR_TIMED_OUT');assert.equal(d.eventos[2].clase,'TypeError');}finally{await rm(carpeta,{recursive:true,force:true});}
});
test('promedio y percentil 95 reflejan muestras reales sin mutar la serie',()=>{
 const datos=[100,10,20,30];assert.deepEqual(estadisticaMuestras(datos),{promedio:40,p95:100,pico:100});assert.deepEqual(datos,[100,10,20,30]);assert.deepEqual(estadisticaMuestras([]),{promedio:0,p95:0,pico:0});
});

import { procesarCuenta as procesarCuentaAysam } from '../src/core/procesarCuentaAysam.js';
const aysamSinDeudaFixture = () => ({code:0,error_message:null,data:{infoDeuda:false,deuda:{urlInformeDeuda:'section/download/informe-deuda/CUENTA_FICTICIA/TOKEN_FICTICIO/imprimir'},datosCuenta:{resumenEstados:'<p class="boxwid_color_estado_ok">Sin Deuda</p>',totalDeudaVencida:'$0,00',tienePlanPago:false,montoProxFactura:'--',fVencProxFactura:'--'}}});
test('AYSAM reconoce la variante real sin listado con confirmación explícita de saldo cero',()=>{
 const r=procesarCuentaAysam(aysamSinDeudaFixture());
 assert.equal(r.estado,'SIN DEUDA');assert.equal(r.deudaTotal,0);assert.equal(r.deudaVencida,0);assert.equal(r.deudaNoVencida,0);assert.equal(r.cantidadFacturas,0);assert.deepEqual(r.facturas,[]);assert.equal(r.tienePlanPago,false);
});
test('AYSAM no interpreta estructuras incompletas ni indicadores contradictorios como saldo cero',()=>{
 const variantes=[r=>delete r.data.infoDeuda,r=>r.data.infoDeuda=true,r=>delete r.data.datosCuenta.resumenEstados,r=>r.data.datosCuenta.resumenEstados='Con Deuda',r=>r.data.datosCuenta.totalDeudaVencida='$1.000,00',r=>r.data.datosCuenta.tienePlanPago=true,r=>r.data.datosCuenta.montoProxFactura='$500,00',r=>r.data.datosCuenta.fVencProxFactura='01/12/2026',r=>r.data.deuda={},r=>r.data.deuda.facturas=null,r=>r.data.deuda.otroSaldo=50,r=>r.code=1];
 for(const cambiar of variantes){const r=aysamSinDeudaFixture();cambiar(r);const resultado=procesarCuentaAysam(r);assert.equal(resultado.estado,'ERROR');assert.equal(resultado.deudaTotal,undefined);}
});
test('AYSAM conserva la extracción de facturas y rechaza importes inválidos',()=>{
 const r=aysamSinDeudaFixture();r.data.infoDeuda=true;r.data.deuda.facturas=[{importe:'120.5',vencida:1},{importe:50,vencida:0}];
 const resultado=procesarCuentaAysam(r);assert.equal(resultado.estado,'CON DEUDA');assert.equal(resultado.deudaTotal,170.5);assert.equal(resultado.deudaVencida,120.5);assert.equal(resultado.deudaNoVencida,50);assert.equal(resultado.cantidadFacturas,2);
 for(const importe of [null,'',-1,'abc']){r.data.deuda.facturas=[{importe}];assert.equal(procesarCuentaAysam(r).estado,'ERROR');}
});

test('producción usa configuración del servidor, no controles técnicos del cliente',()=>{
  const o=opcionesConsulta(parametrosProduccion({diagnostico:'1',limite:'5',motorEdemsa:'playwright',concurrenciaEdemsa:'3',cacheHoras:'0',forzarActualizacion:'1'},{}));
  assert.equal(o.diagnostico,false);assert.equal(o.limite,0);assert.deepEqual(o.motores,{edemsa:'crawlee',ecogas:'crawlee'});assert.deepEqual(o.concurrencias,{edemsa:1,ecogas:3});assert.equal(o.cacheVigencia,'ilimitada');assert.equal(o.forzarActualizacion,true);
  assert.deepEqual(opcionesConsulta(parametrosProduccion({}, {SCRAPING_EDEMSA_CONCURRENCIA:'2',SCRAPING_ECOGAS_CONCURRENCIA:'3'})).concurrencias,{edemsa:2,ecogas:3});
  assert.throws(()=>opcionesConsulta(parametrosProduccion({}, {SCRAPING_ECOGAS_CONCURRENCIA:'4'})),/fuera de rango/);
  for(const ip of ['127.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(esConexionLocal(ip),true);
  assert.equal(esConexionLocal('192.168.0.10'),false);
});

import { crearCoordinadorNavegador, aplicarCupoCrawler, concurrenciaFija } from '../src/core/concurrenciaGlobal.js';
import { registrarEtapa, resumirEtapas } from '../src/core/tiemposConsulta.js';
test('límite compartido respeta todos los máximos y redistribuye solo al finalizar',()=>{
  for(const limite of [2,3,4,5,6]) for(const edemsa of [1,2,3]) for(const ecogas of [1,2,3]) {
    for(const primero of ['edemsa','ecogas']) {
      const max={edemsa,ecogas};const c=crearCoordinadorNavegador(['edemsa','ecogas'],max,limite);
      const otro=primero==='edemsa'?'ecogas':'edemsa';const a=c.cupo(primero), b=c.cupo(otro);
      assert.ok(a>=1&&a<=max[primero]&&b>=1&&b<=max[otro]&&a+b<=limite);
      const cambios=[];c.suscribir(otro,n=>cambios.push(n));
      c.terminar(primero);c.terminar(primero);assert.equal(c.cupo(otro),Math.min(max[otro],limite));
      assert.deepEqual(cambios,[b,Math.min(max[otro],limite)]);
      c.terminar(otro);assert.deepEqual(c.resumen().repartos.at(-1).cupos,{});
    }
  }
});
test('Ecogas recibe dos cupos al inicio y tres al terminar EDEMSA; fija mínimo, máximo y concurrencia deseada',()=>{
  const c=crearCoordinadorNavegador(['edemsa','ecogas'],{edemsa:2,ecogas:3},3);
  assert.deepEqual([c.cupo('edemsa'),c.cupo('ecogas')],[1,2]);
  const crawler={};assert.equal(aplicarCupoCrawler(crawler,2),false);
  crawler.autoscaledPool={minConcurrency:1,maxConcurrency:2,desiredConcurrency:1};
  const quitar=c.suscribir('ecogas',n=>aplicarCupoCrawler(crawler,n));
  c.terminar('edemsa');assert.equal(crawler.autoscaledPool.maxConcurrency,3);assert.equal(crawler.autoscaledPool.minConcurrency,3);assert.equal(crawler.autoscaledPool.desiredConcurrency,3);quitar();
});
test('el pico real global cuenta solo intentos activos y la liberación es idempotente',()=>{
  const c=crearCoordinadorNavegador(['edemsa','ecogas'],{edemsa:2,ecogas:3},3);
  const a=c.comenzarIntento(),b=c.comenzarIntento(),d=c.comenzarIntento();a();a();b();d();const e=c.comenzarIntento();e();assert.equal(c.resumen().picoReal,3);
});
test('procesador libera cupos también si falla antes de abrir navegador',async()=>{
  let resolver;const espera=new Promise(r=>resolver=r); const maximos=[];
  const p=ejecutarServicios({edemsa:async()=>{await espera;throw new Error('simulado');},ecogas:async(_r,_p,o)=>{
    maximos.push(o.coordinadorNavegador.cupo('ecogas'));await new Promise(r=>{const quitar=o.coordinadorNavegador.suscribir('ecogas',n=>{if(n===3)r();});});maximos.push(o.coordinadorNavegador.cupo('ecogas'));return 'eco.xlsx';
  }},['edemsa','ecogas'],'maestro',()=>{},{concurrencias:{edemsa:2,ecogas:3},limiteNavegador:3});resolver();const {resumen}=await p;assert.deepEqual(maximos,[2,3]);assert.equal(resumen.servicios.edemsa.estado,'error');assert.equal(resumen.navegador.limite,3);
});
test('métricas de etapas agregan duraciones sin guardar cuentas ni payloads',()=>{
  const opciones={tiemposEtapas:{}};registrarEtapa(opciones,'edemsa','formulario',20);registrarEtapa(opciones,'edemsa','formulario',40);
  assert.deepEqual(resumirEtapas(opciones.tiemposEtapas.edemsa),{formulario:{muestras:2,totalMs:60,maxMs:40,promedioMs:30}});
});
test('producción limita navegador mediante entorno y diagnóstico valida su rango',()=>{
  assert.equal(opcionesConsulta(parametrosProduccion({},{})).limiteNavegador,3);
  assert.equal(opcionesConsulta(parametrosProduccion({limiteNavegador:'2'},{SCRAPING_NAVEGADOR_MAXIMO:'3'})).limiteNavegador,3);
  assert.equal(opcionesConsulta({limiteNavegador:'4'}).limiteNavegador,4);
  assert.equal(opcionesConsulta({limiteNavegador:'6'}).limiteNavegador,6);
  assert.throws(()=>opcionesConsulta({limiteNavegador:'7'}),/fuera de rango/);
});

import { recursoEdemsaPrescindible, observarRendimientoRed, resumirRed } from '../src/core/redRendimiento.js';
test('EDEMSA conserva filtros gráficos y no bloquea documentos, scripts, CSS ni solicitudes de datos',()=>{
  const req=(tipo,url='https://oficinavirtual.edemsa.com/prueba')=>({resourceType:()=>tipo,url:()=>url});
  for(const tipo of ['image','font','media','manifest']) assert.equal(recursoEdemsaPrescindible(req(tipo)),true);
  for(const tipo of ['document','script','stylesheet','xhr','fetch','other']) assert.equal(recursoEdemsaPrescindible(req(tipo)),false);
  assert.equal(recursoEdemsaPrescindible(req('manifest','https://otro.example/manifest.json')),false);
  assert.equal(recursoEdemsaPrescindible(req('manifest','https://edemsa.com.ejemplo.test/manifest.json')),false);
});
test('red agregada distingue bloqueos de fallos, mide primera parte y elimina listeners',()=>{
  const page=new EventEmitter(), opciones={redRendimiento:{}};
  const red=observarRendimientoRed(page,'edemsa',opciones);
  const req=(tipo,url)=>({resourceType:()=>tipo,url:()=>url});
  const datos=req('fetch','https://oficinavirtual.edemsa.com/privado?cuenta=123');
  const imagen=req('image','https://oficinavirtual.edemsa.com/img.png');
  const fallo=req('xhr','https://oficinavirtual.edemsa.com/error');
  const externo=req('fetch','https://otro.example/privado');
  for(const r of [datos,imagen,fallo,externo])page.emit('request',r);
  page.emit('response',{request:()=>datos,status:()=>200});page.emit('requestfinished',datos);
  red.bloqueo(imagen);red.bloqueo(imagen);page.emit('requestfailed',imagen);page.emit('requestfailed',fallo);
  page.emit('response',{request:()=>externo,status:()=>404});page.emit('requestfinished',externo);
  red.cerrar();
  const m=resumirRed(opciones.redRendimiento.edemsa);
  assert.equal(m.bloqueados,1);assert.deepEqual(m.http,{'200':1});
  assert.equal(m.porTipo.fetch.completadas,1);assert.equal(m.porTipo.fetch.solicitudes,1);assert.equal(m.porTipo.image.fallidas,0);assert.equal(m.porTipo.xhr.fallidas,1);
  assert.ok(m.porTipo.fetch.promedioMsHastaHeaders>=0);assert.equal(m.porTipo.image.promedioMsHastaFin,null);
  assert.doesNotMatch(JSON.stringify(m),/https|privado|cuenta/);
  for(const n of ['request','response','requestfinished','requestfailed'])assert.equal(page.listenerCount(n),0);
  assert.deepEqual(resumirRed(),{bloqueados:0,http:{},porTipo:{}});
});

const aysamAvisoEmailFixture = () => {
 const r=aysamSinDeudaFixture();
 Object.assign(r.data.datosCuenta,{resumenEstados:'<p class="boxwid_color_estado_noinfo">•EMAIL Aviso de Deuda</p>',displayBtnEstadoCta:true,isEstadoCorte:0,displayBtnPlanPago:false,showWidgetDeudaVencida:true,codigo:[{codigo:12,tipo:7}]});
 return r;
};
test('AYSAM reconoce saldo cero con aviso EMAIL confirmado y conserva el aviso',()=>{
 const r=procesarCuentaAysam(aysamAvisoEmailFixture());
 assert.equal(r.estado,'SIN DEUDA');assert.equal(r.deudaTotal,0);assert.equal(r.deudaVencida,0);assert.equal(r.cantidadFacturas,0);assert.deepEqual(r.facturas,[]);assert.match(r.avisoEstado,/EMAIL Aviso de Deuda/);
});
test('AYSAM no convierte avisos desconocidos o contradictorios en saldo cero',()=>{
 const variantes=[r=>r.data.infoDeuda=true,r=>r.data.datosCuenta.totalDeudaVencida='$1,00',r=>r.data.datosCuenta.isEstadoCorte=1,r=>delete r.data.datosCuenta.isEstadoCorte,r=>r.data.datosCuenta.codigo=[],r=>r.data.datosCuenta.codigo.push({codigo:99,tipo:1}),r=>r.data.datosCuenta.codigo[0].tipo=8,r=>r.data.datosCuenta.resumenEstados='Aviso de corte',r=>r.data.datosCuenta.displayBtnEstadoCta=false,r=>r.data.datosCuenta.showWidgetDeudaVencida=false,r=>r.data.datosCuenta.tienePlanPago=true,r=>r.data.datosCuenta.displayBtnPlanPago=true,r=>r.data.datosCuenta.montoProxFactura='$500,00',r=>r.data.datosCuenta.fVencProxFactura='01/12/2026',r=>r.data.deuda.facturas=null,r=>r.data.deuda={otroSaldo:0}];
 for(const cambiar of variantes){const r=aysamAvisoEmailFixture();cambiar(r);const resultado=procesarCuentaAysam(r);assert.equal(resultado.estado,'ERROR');assert.equal(resultado.deudaTotal,undefined);}
});

test('concurrencia fija respeta los valores elegidos y reparte global 4, 5 y 6',()=>{
  for(const [limite, esperado] of [[3,[1,2]],[4,[2,2]],[5,[2,3]],[6,[3,3]]]) {
    const c=crearCoordinadorNavegador(['edemsa','ecogas'],{edemsa:3,ecogas:3},limite);
    assert.deepEqual([c.cupo('edemsa'),c.cupo('ecogas')],esperado);
  }
  assert.deepEqual(concurrenciaFija(3),{minConcurrency:3,maxConcurrency:3,autoscaledPoolOptions:{desiredConcurrency:3}});
  const crawler={autoscaledPool:{minConcurrency:3,maxConcurrency:3,desiredConcurrency:3}};
  aplicarCupoCrawler(crawler,2);
  assert.deepEqual(crawler.autoscaledPool,{minConcurrency:2,maxConcurrency:2,desiredConcurrency:2});
});
