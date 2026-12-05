const base = process.env.CDP;
const tabs = await (await fetch(`${base}/json/new?${encodeURIComponent('http://127.0.0.1:5199/#/store')}`, { method: 'PUT' })).json();
const ws = new WebSocket(tabs.webSocketDebuggerUrl);
let id=0; const pending=new Map(); const errors=[];
const send=(m,p={})=>new Promise(r=>{const i=++id;pending.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}));});
const ev=async x=>(await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true})).result.value;
await new Promise(r=>ws.onopen=r);
ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m.result);pending.delete(m.id);} if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);};
await send('Runtime.enable'); await send('Page.enable');
await new Promise(r=>setTimeout(r,3500));
// 拦截下载,验证导出 JSON 结构
const pack = await ev(`(async () => {
  const blob = await new Promise((resolve) => {
    const orig = URL.createObjectURL;
    URL.createObjectURL = (b) => { resolve(b); return orig(b); };
    [...document.querySelectorAll('button')].find(b=>b.textContent.includes('导出')).click();
  });
  return JSON.parse(await blob.text());
})()`);
const keys = Object.keys(pack);
const valid = pack.version===1 && pack.rack && pack.program && Array.isArray(pack.vehicles) && pack.vehicles.length===10 && pack.store;
console.log(JSON.stringify({ keys, vehicleCount: pack.vehicles.length, nozzleCount: pack.rack.nozzles.length, stages: pack.program.stages.length, valid, errors }));
process.exit(0);
