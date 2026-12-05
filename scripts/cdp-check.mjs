// 最小 CDP 驱动:打开页面、收集 console/异常、等待后截图
const base = process.env.CDP || 'http://127.0.0.1:9333';
const targetUrl = process.argv[2] ?? 'http://127.0.0.1:5199/#/simulation';
const shotPath = process.argv[3] ?? 'cdp-shot.png';

const tabs = await (await fetch(`${base}/json/new?${encodeURIComponent(targetUrl)}`, { method: 'PUT' })).json();
const ws = new WebSocket(tabs.webSocketDebuggerUrl);
let id = 0;
const pending = new Map();
const logs = [];
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

await new Promise((r) => (ws.onopen = r));
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg.result);
    pending.delete(msg.id);
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    logs.push(`[console.${msg.params.type}] ${msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ')}`);
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const e = msg.params.exceptionDetails;
    logs.push(`[exception] ${e.text} ${e.exception?.description ?? ''}`);
  }
};
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: targetUrl });
await new Promise((r) => setTimeout(r, 7000));
const metrics = await send('Runtime.evaluate', {
  expression: `(() => {
    const app = document.getElementById('app');
    const canvas = document.querySelector('canvas');
    const chips = [...document.querySelectorAll('.chip')].map((c) => c.textContent);
    const gl = canvas ? (() => { try { return !!canvas.getContext('webgl2'); } catch { return false; } })() : false;
    return {
      appText: app ? app.innerText.slice(0, 400) : 'NO APP',
      canvasSize: canvas ? [canvas.width, canvas.height] : null,
      webgl2: gl,
      chips,
      bodyChildren: document.body.children.length,
    };
  })()`,
  returnByValue: true,
});
const shot = await send('Page.captureScreenshot', { format: 'png' });
const { writeFileSync } = await import('node:fs');
writeFileSync(shotPath, Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify(metrics.result.value, null, 2));
console.log('---- console logs ----');
console.log(logs.join('\n') || '(none)');
ws.close();
process.exit(0);
