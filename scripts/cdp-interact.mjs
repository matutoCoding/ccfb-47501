// CDP 交互冒烟:点击播放控制、切换车型、触发覆盖评估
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
    errors.push(msg.params.exceptionDetails.text + ' ' + (msg.params.exceptionDetails.exception?.description ?? ''));
  }
};
await send('Runtime.enable');
await send('Page.enable');
await send('Page.navigate', { url: targetUrl });
await new Promise((r) => setTimeout(r, 2500));

// 1. 点"显示盲区框"
const blindClicked = await evalJs(`(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('盲区框'));
  btn?.click();
  return btn?.textContent;
})()`);
// 2. 切换车型为硬派 SUV
const switched = await evalJs(`(() => {
  const sel = document.querySelectorAll('select')[1];
  if (!sel) return 'no select';
  sel.value = 'v08';
  sel.dispatchEvent(new Event('change'));
  return sel.value;
})()`);
await new Promise((r) => setTimeout(r, 1500));
// 3. 4× 快进并等待
await evalJs(`(() => {
  const sel = document.querySelectorAll('select')[0];
  sel.value = '4'; sel.dispatchEvent(new Event('change'));
})()`);
await new Promise((r) => setTimeout(r, 4000));
const midState = await evalJs(`[...document.querySelectorAll('.chip')].map((c) => c.textContent)`);
// 4. 跳到覆盖检查页并运行评估
await evalJs(`location.hash = '#/coverage'`);
await new Promise((r) => setTimeout(r, 800));
const evalResult = await evalJs(`(async () => {
  const btn = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('仅评估当前车型'));
  btn.click();
  await new Promise((r) => setTimeout(r, 9000));
  return {
    status: document.getElementById('eval-status')?.textContent,
    cards: document.querySelectorAll('.card').length,
    tableRows: document.querySelectorAll('tbody tr').length,
  };
})()`);
const finalErrors = await evalJs(`window.__caughtErrors ?? null`);
const shot = await send('Page.captureScreenshot', { format: 'png' });
const { writeFileSync } = await import('node:fs');
writeFileSync(process.argv[2] ?? '/tmp/shots/interact.png', Buffer.from(shot.data, 'base64'));
console.log(JSON.stringify({ blindClicked, switched, midState, evalResult, finalErrors, errors }, null, 2));
ws.close();
process.exit(0);
