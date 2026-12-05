const base = process.env.CDP;
const tabs = await (await fetch(`${base}/json/new?${encodeURIComponent('http://127.0.0.1:5199/#/simulation')}`, { method: 'PUT' })).json();
const ws = new WebSocket(tabs.webSocketDebuggerUrl);
let id=0; const pending=new Map(); const errors=[];
const send=(m,p={})=>new Promise(r=>{const i=++id;pending.set(i,r);ws.send(JSON.stringify({id:i,method:m,params:p}));});
const ev=async x=>(await send('Runtime.evaluate',{expression:x,returnByValue:true,awaitPromise:true})).result.value;
await new Promise(r=>ws.onopen=r);
ws.onmessage=e=>{const m=JSON.parse(e.data); if(m.id&&pending.has(m.id)){pending.get(m.id)(m.result);pending.delete(m.id);} if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.text);};
await send('Runtime.enable'); await send('Page.enable');
await new Promise(r=>setTimeout(r,3000));
// 4x 跑到泡沫阶段(进度约30-50%)
await ev(`(()=>{const s=document.querySelectorAll('select')[0];s.value='4';s.dispatchEvent(new Event('change'));})()`);
await new Promise(r=>setTimeout(r,26000));
const state = await ev(`[...document.querySelectorAll('.chip')].map(c=>c.textContent)`);
const shot = await send('Page.captureScreenshot',{format:'png'});
const {writeFileSync}=await import('node:fs');
writeFileSync(process.argv[2],Buffer.from(shot.data,'base64'));
console.log(JSON.stringify({state,errors}));process.exit(0);
