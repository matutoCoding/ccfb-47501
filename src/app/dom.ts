/** 极简 DOM 构造辅助:h('div', {class:'x'}, [children...]) */
export type Child = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  children: Child | Child[] = [],
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (k === 'checked' || k === 'selected' || k === 'disabled') {
      if (v) el.setAttribute(k, '');
    } else if (k === 'value') {
      (el as HTMLInputElement).value = String(v);
    } else if (k.startsWith('on') && typeof v === 'function') {
      el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    } else if (k === 'dataset') {
      Object.assign(el.dataset, v);
    } else {
      el.setAttribute(k, String(v));
    }
  }
  const list = Array.isArray(children) ? children : [children];
  for (const c of list) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: HTMLElement): void {
  el.replaceChildren();
}

export function mount(el: HTMLElement, node: Node): void {
  el.replaceChildren(node);
}

export function toast(message: string, durationMs = 2200): void {
  const t = h('div', { class: 'toast', text: message });
  document.body.append(t);
  setTimeout(() => t.remove(), durationMs);
}

export function download(filename: string, content: string, mime = 'application/json'): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export function fmt(n: number, digits = 1): string {
  return n.toFixed(digits);
}

export function pct(n: number, digits = 1): string {
  return `${(n * 100).toFixed(digits)}%`;
}

/** 滑块 + 数字输入联动 */
export function slider(
  value: number,
  min: number,
  max: number,
  step: number,
  unit: string,
  onChange: (v: number) => void,
): HTMLElement {
  const range = h('input', {
    type: 'range',
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
  }) as HTMLInputElement;
  const num = h('input', {
    type: 'number',
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
    style: 'width:84px',
  }) as HTMLInputElement;
  const sync = (v: number) => {
    const clamped = Math.min(max, Math.max(min, v));
    range.value = String(clamped);
    num.value = String(clamped);
    onChange(clamped);
  };
  range.addEventListener('input', () => sync(Number(range.value)));
  num.addEventListener('change', () => sync(Number(num.value)));
  return h('div', { class: 'row' }, [range, num, h('span', { class: 'muted', text: unit })]);
}
