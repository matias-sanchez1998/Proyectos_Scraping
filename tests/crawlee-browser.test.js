// Prueba de integración local: no contacta a prestadoras ni a CapSolver.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { consultarConCrawlee } from '../src/core/crawleeConsultas.js';

test('dos Crawlee en paralelo, misma URL, distintas cuentas y un reintento', { timeout: 120000 }, async () => {
  const server = createServer((_, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<html><body><div id="resultado">OK</div></body></html>'); });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/`;
  const resultados = [];
  const intentos = new Map();
  const opciones = {picosConcurrencia:{}};
  const crear = servicio => consultarConCrawlee({
    servicio, cuentas: ['1', '2'], url, concurrencia: 2, reintentos: 1, timeoutMs: 20000, opciones,
    async consultar(page, cuenta) {
      const clave = `${servicio}-${cuenta}`;
      intentos.set(clave, (intentos.get(clave) || 0) + 1);
      if (clave === 'edemsa-1' && intentos.get(clave) === 1) throw new Error('fallo transitorio simulado');
      await page.goto(url);
      return await page.locator('#resultado').textContent();
    },
    terminar(cuenta, dato, error) { resultados.push({ servicio, cuenta, dato, error }); },
  });
  try {
    const ejecuciones = await Promise.allSettled([crear('edemsa'), crear('ecogas')]);
    for (const r of ejecuciones) if (r.status === 'rejected') throw r.reason;
    assert.equal(resultados.length, 4);
    assert.equal(new Set(resultados.map(r => `${r.servicio}-${r.cuenta}`)).size, 4);
    assert.ok(resultados.every(r => r.dato === 'OK' && !r.error));
    assert.equal(intentos.get('edemsa-1'), 2);
    for (const s of ['edemsa','ecogas']) assert.ok(opciones.picosConcurrencia[s]>=1 && opciones.picosConcurrencia[s]<=2);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

import { consultarConPlaywright } from '../src/core/playwrightConsultas.js';
test('Playwright directo procesa dos cuentas con el mismo extractor', { timeout:120000 }, async () => {
  const resultados=[];
  await consultarConPlaywright({servicio:'prueba',cuentas:['1','2'],concurrencia:2,reintentos:0,timeoutMs:15000,
    async consultar(page,cuenta){await page.setContent(`<div id="resultado">${cuenta}</div>`); return page.locator('#resultado').textContent();},
    terminar(cuenta,dato,error){resultados.push({cuenta,dato,error});}});
  assert.equal(resultados.length,2);
  assert.ok(resultados.every(r=>r.cuenta===r.dato&&!r.error));
});

import { crearCoordinadorNavegador } from '../src/core/concurrenciaGlobal.js';
import { setTimeout as esperar } from 'node:timers/promises';
test('dos Crawlee comparten máximo global y amplían cupo del que sigue, con contextos independientes', {timeout:120000}, async()=>{
  const c=crearCoordinadorNavegador(['edemsa','ecogas'],{edemsa:2,ecogas:3},3);
  const opciones={coordinadorNavegador:c,picosConcurrencia:{},navegadoresAbiertos:{}};
  const vistos=[], topes=[];
  const crear=(servicio,cuentas,concurrencia)=>consultarConCrawlee({servicio,cuentas,url:'http://127.0.0.1:1/',concurrencia,reintentos:0,timeoutMs:15000,opciones,
    async consultar(page,cuenta){
      topes.push([servicio,c.cupo(servicio)]);
      // Cada cuenta tiene su propio contexto, incluso si reutiliza Chromium.
      assert.equal((await page.context().cookies()).length,0);
      await page.context().addCookies([{name:'prueba',value:cuenta,url:'http://localhost/'}]);
      await page.setContent('<div id="resultado">OK</div>');await esperar(servicio==='edemsa'?150:1000);
      return page.locator('#resultado').textContent();
    },terminar(cuenta,dato,error){vistos.push({servicio,cuenta,dato,error});}}).finally(()=>c.terminar(servicio));
  const resultados=await Promise.allSettled([crear('edemsa',['1'],2),crear('ecogas',['1','2','3','4','5','6','7','8'],3)]);
  for(const r of resultados) if(r.status==='rejected') throw r.reason;
  assert.equal(vistos.length,9);assert.ok(vistos.every(v=>v.dato==='OK'&&!v.error));
  assert.ok(c.resumen().picoReal<=3);assert.ok(opciones.picosConcurrencia.edemsa<=1);assert.ok(opciones.picosConcurrencia.ecogas<=3);
  assert.ok(topes.some(([s,n])=>s==='ecogas'&&n===3));assert.ok(opciones.navegadoresAbiertos.ecogas>=1);
});

// Interceptación exclusivamente local de prueba: no se consulta a EDEMSA.
test('EDEMSA interpreta pantalla confirmada, conserva detalle y detecta verificación', {timeout:120000},async()=>{
  const { chromium }=await import('playwright');
  const { consultarNIC }=await import('../src/scrapers/edemsa.js');
  const browser=await chromium.launch({headless:true});
  const resumen=(total,detalle)=>`<main><p>Titular de la cuenta:</p><span>Titular de prueba</span><p>Dirección del suministro:</p><span>Domicilio de prueba</span><p>Total:</p><span>${total}</span>${detalle}</main>`;
  const casos=[
    {nombre:'saldo cero',html:resumen('$0,00','<p>No existen facturas adeudadas</p>'),total:0,cantidad:0},
    {nombre:'deuda con detalle',html:resumen('$100,00','<section><strong>Factura N° F1 - Período: 2026-01</strong><table><tbody><tr><td data-label="VENCIMIENTO">1</td><td data-label="IMPORTE">$100,00</td><td data-label="FECHA DE VTO">01/02/2026</td><td data-label="ESTADO DE PAGO">Pendiente</td></tr></tbody></table></section>'),total:100,cantidad:1},
    {nombre:'verificación de seguridad',html:'<main>Verificación de seguridad</main>',seguridad:true},
  ];
  try {
    for(const caso of casos){
      const contexto=await browser.newContext();
      try{
        const page=await contexto.newPage();
        await page.route('**/*',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><html lang="es"><head><meta charset="utf-8"></head><body><main><input placeholder="Ingresa tu NIC"><button id="consultar">Consultar</button></main><script>document.querySelector('#consultar').onclick=()=>{document.body.innerHTML=${JSON.stringify(caso.html)}};</script></body></html>`}));
        if(caso.seguridad) await assert.rejects(consultarNIC(page,'123456'),e=>e.code==='SEGURIDAD');
        else {const r=await consultarNIC(page,'123456');assert.equal(await page.evaluate(()=>document.characterSet),'UTF-8',caso.nombre);assert.equal(r.direccion,'Domicilio de prueba',caso.nombre);assert.equal(r.deudaTotal,caso.total,caso.nombre);assert.equal(r.cantidadFacturas,caso.cantidad,caso.nombre);assert.equal(r.detalleVerificado,true,caso.nombre);}
      }catch(error){throw new Error(`Caso EDEMSA: ${caso.nombre}: ${error.message}`,{cause:error});}
      finally{await contexto.close();}
    }
  }finally{await browser.close();}
});

// No navega fuera del navegador; requiere Crawlee y Chromium instalados.
test('modo fijo ejecuta tres cuentas a la vez aunque no haya autoescalado', {timeout:120000}, async()=>{
  const opciones={picosConcurrencia:{}};
  let entradas=0, liberar;
  const barrera=new Promise(r=>{liberar=r;});
  const resultados=[];
  await consultarConCrawlee({servicio:'edemsa',cuentas:['1','2','3'],url:'http://127.0.0.1:1/',concurrencia:3,reintentos:0,timeoutMs:30000,opciones,
    async consultar(page,cuenta){
      entradas++; if(entradas===3) liberar();
      await barrera;
      await page.setContent(`<div id="resultado">${cuenta}</div>`);
      return page.locator('#resultado').textContent();
    },terminar(cuenta,dato,error){resultados.push({cuenta,dato,error});}});
  assert.equal(opciones.picosConcurrencia.edemsa,3);
  assert.equal(resultados.length,3);
  assert.ok(resultados.every(r=>r.cuenta===r.dato&&!r.error));
});
