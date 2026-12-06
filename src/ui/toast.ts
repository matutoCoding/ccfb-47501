import { h } from './dom';

let wrap: HTMLDivElement | null = null;

function ensureWrap(): HTMLDivElement {
  if (!wrap) {
    wrap = h('div', { class: 'toast-wrap' });
    document.body.append(wrap);
  }
  return wrap;
}

export function toast(msg: string, kind: 'info' | 'ok' | 'err' = 'info', duration = 2600): void {
  const el = h('div', { class: `toast ${kind === 'info' ? '' : kind}` }, msg);
  ensureWrap().append(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateX(16px)';
    el.style.transition = 'opacity .25s, transform .25s';
    setTimeout(() => el.remove(), 280);
  }, duration);
}
