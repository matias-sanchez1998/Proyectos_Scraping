import test from 'node:test';
import assert from 'node:assert/strict';
import { instalarBloqueoEdemsa, modoBloqueoEdemsa, patronesEstaticos, resumirRecursosEstaticos } from '../src/core/bloqueoEdemsa.js';
import { observarRendimientoRed } from '../src/core/redRendimiento.js';
import { EventEmitter } from 'node:events';
test('la alternativa nativa utiliza Crawlee sin page.route y conserva el modo estable por defecto',async()=>{
  assert.equal(modoBloqueoEdemsa('desconocido'),'route');assert.equal(modoBloqueoEdemsa('nativo'),'nativo');
  const page={route(){throw new Error('no debe interceptar');}};let invocado=false;
  await instalarBloqueoEdemsa(page,{modo(m){assert.equal(m,'nativo');}},{modo:'nativo',cargar:async()=>({playwrightUtils:{async blockRequests(p,o){assert.equal(p,page);assert.deepEqual(o.urlPatterns,patronesEstaticos());assert.ok(o.urlPatterns.every(s=>s.startsWith('https://oficinavirtual.edemsa.com/')));assert.ok(o.urlPatterns.every(s=>! /\.(css|js|pdf)$/.test(s)));invocado=true;}}})});assert.ok(invocado);
});
test('modo route mantiene el bloqueo original',async()=>{
  let handler, bloqueos=0;await instalarBloqueoEdemsa({async route(_,f){handler=f;}},{bloqueo(){bloqueos++;}},{modo:'route'});
  const make=tipo=>({request:()=>({resourceType:()=>tipo,url:()=> 'https://oficinavirtual.edemsa.com/'}),abort:()=> 'abort',continue:()=> 'continue'});
  assert.equal(handler(make('image')),'abort');assert.equal(handler(make('xhr')),'continue');assert.equal(handler(make('stylesheet')),'continue');assert.equal(bloqueos,1);
});
test('medición HTTP agrega solo JS y CSS propios, nunca URL o datos',()=>{
  const e=(name,initiatorType,transferSize,encodedBodySize)=>({name,initiatorType,transferSize,encodedBodySize});
  const origin='https://oficinavirtual.edemsa.com';
  assert.deepEqual(resumirRecursosEstaticos([e(origin+'/main.js','script',0,200),e(origin+'/main.css','link',500,200),e(origin+'/datos','fetch',0,200),e('https://otro.com/main.js','script',0,200)]),{recursos:2,localesProbables:1,bytesTransferidos:500});
});
test('red cuenta bloqueos nativos gráficos y no oculta errores de API',()=>{
  const p=new EventEmitter();const op={redRendimiento:{}};const red=observarRendimientoRed(p,'edemsa',op);red.modo('nativo');
  for(const tipo of ['image','xhr']){const r={resourceType:()=>tipo,url:()=> 'https://oficinavirtual.edemsa.com/assets/a.png',failure:()=>({errorText:'net::ERR_BLOCKED_BY_CLIENT'})};p.emit('request',r);p.emit('requestfailed',r);}
  red.cacheHttp({recursos:2,localesProbables:1,bytesTransferidos:500});red.cerrar();const m=op.redRendimiento.edemsa;assert.equal(m.bloqueados,1);assert.equal(m.porTipo.xhr.fallidas,1);assert.equal(m.cacheHttp.localesProbables,1);assert.equal(m.modosBloqueo.nativo,1);
});
