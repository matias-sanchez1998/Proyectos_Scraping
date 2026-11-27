import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {instalarBloqueoEdemsa} from '../src/core/bloqueoEdemsa.js';

test('Crawlee bloquea gráficos sin impedir caché HTTP y conserva aislamiento entre contextos', {timeout:60000}, async()=>{
  const {chromium}=await import('playwright');
  const hits={js:0,css:0,img:0,api:0};
  const server=createServer((req,res)=>{
    const p=new URL(req.url,'http://localhost').pathname;
    const send=(type,body,cache='no-store')=>{res.writeHead(200,{'Content-Type':type,'Cache-Control':cache});res.end(body);};
    if(p==='/assets/main.js'){hits.js++;return send('application/javascript','window.scriptOK=true;','public, max-age=3600');}
    if(p==='/assets/main.css'){hits.css++;return send('text/css','body { color: rgb(12, 34, 56); }','public, max-age=3600');}
    if(p==='/assets/logo.png'){hits.img++;return send('image/png','fake');}
    if(p==='/api/datos'){hits.api++;return send('application/json',JSON.stringify({valor:hits.api}));}
    send('text/html; charset=utf-8','<!doctype html><link rel="stylesheet" href="/assets/main.css"><script src="/assets/main.js"></script><img src="/assets/logo.png"><main>OK</main>');
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const url=`http://127.0.0.1:${server.address().port}`;
  let browser;
  try{
    browser=await chromium.launch({headless:true});
    for(const modo of ['route','nativo']){
      Object.keys(hits).forEach(k=>hits[k]=0);
      const ctx=await browser.newContext();
      try{
        const page=await ctx.newPage();
        await instalarBloqueoEdemsa(page,{bloqueo(){}},{modo,origen:url});
        for(let i=1;i<=2;i++){
          await page.goto(`${url}/pagina?i=${i}`,{waitUntil:'load'});
          assert.equal(await page.evaluate(()=>window.scriptOK),true);
          assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).color),'rgb(12, 34, 56)');
          assert.equal(await page.evaluate(async()=> (await (await fetch('/api/datos')).json()).valor),i);
        }
        assert.equal(hits.img,0);assert.equal(hits.api,2);
        assert.equal(hits.js,modo==='route'?2:1);assert.equal(hits.css,modo==='route'?2:1);
        await ctx.addCookies([{name:'cuenta',value:'prueba',url}]);
      }finally{await ctx.close();}
      const ctx2=await browser.newContext();
      try{
        assert.equal((await ctx2.cookies()).length,0);
        const page=await ctx2.newPage();await instalarBloqueoEdemsa(page,{bloqueo(){}},{modo,origen:url});
        await page.goto(`${url}/otra`,{waitUntil:'load'});
        assert.equal(hits.js,modo==='route'?3:2);assert.equal(hits.css,modo==='route'?3:2);
      }finally{await ctx2.close();}
      console.log(`${modo}: ${JSON.stringify(hits)}`);
    }
  }finally{await browser?.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
