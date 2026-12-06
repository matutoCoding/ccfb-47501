import { clear, h } from './dom';

export type PageId = 'vehicles' | 'rigs' | 'programs' | 'simulation' | 'coverage' | 'store';

export interface PageDef {
  id: PageId;
  label: string;
  icon: string;
  mount: (container: HTMLElement) => void | Promise<void>;
}

const navEl = document.getElementById('nav')!;
const viewEl = document.getElementById('view')!;
const defs: PageDef[] = [];
let active: PageId | null = null;
const mounted = new Set<PageId>();

export function registerPage(def: PageDef): void {
  defs.push(def);
}

export function navigate(id: PageId): void {
  const def = defs.find((d) => d.id === id);
  if (!def) return;
  active = id;
  location.hash = `#/${id}`;
  renderNav();
  clear(viewEl);
  mounted.add(id);
  void def.mount(viewEl);
}

function renderNav(): void {
  clear(navEl);
  for (const def of defs) {
    const btn = h(
      'button',
      {
        class: `nav-item ${active === def.id ? 'active' : ''}`,
        onclick: () => navigate(def.id),
      },
      h('span', { class: 'nav-ico' }, def.icon),
      h('span', {}, def.label),
    );
    navEl.append(btn);
  }
}

export function currentPage(): PageId | null {
  return active;
}

export function startRouter(initial: PageId = 'simulation'): void {
  const hash = location.hash.replace(/^#\//, '') as PageId;
  navigate(defs.some((d) => d.id === hash) ? hash : initial);
  window.addEventListener('hashchange', () => {
    const id = location.hash.replace(/^#\//, '') as PageId;
    if (id !== active && defs.some((d) => d.id === id)) navigate(id);
  });
}
