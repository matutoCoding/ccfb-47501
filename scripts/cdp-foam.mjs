// 推进仿真到指定阶段后截图
const base = process.env.CDP || 'http://127.0.0.1:9333';
const targetUrl = 'http://127.0.0.1:5199/#/simulation';
const tabs = await (await fetch(`${base}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' })).json();
const ws = new WebSocket(tabs.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const errors = [];
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
const evalJs = async (expression) =>
  (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
await new Promise((r) => (ws.onopen = r));
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    errors.push(msg.params.exceptionDetails.text);
  }
};
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: targetUrl });
await new Promise((r) => setTimeout(r, 2500));
// 切 4x、开启盲区框,跑到约 40% 进度
await evalJs(`(() => {
  const sels = document.querySelectorAll('select');
  sels[0].value = '4'; sels[0].dispatchEvent(new Event('change'));
  [...document.querySelectorAll('button')].find((b) => b.textContent.includes('盲区框'))?.click();
})()`);
await new Promise((r) => setTimeout(r, 6500));
const state = await evalJs(`[...document.querySelectorAll('.chip')].map((c) => c.textContent)`);
const shot = await send('Page.captureScreenshot', { format: 'png' });
const { writeFileSync } = await import('node:fs');
writeFileSync(process.argv[2] ?? '/tmp/shots/foam.png', Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify({ state, errors }, null, 2));
ws.close();
process.exit(0);
