export type Route =
  | 'vehicles'
  | 'rack'
  | 'program'
  | 'simulation'
  | 'coverage'
  | 'store';

const ROUTES: Route[] = ['vehicles', 'rack', 'program', 'simulation', 'coverage', 'store'];

export const ROUTE_LABELS: Record<Route, string> = {
  vehicles: '车型',
  rack: '喷嘴架',
  program: '洗车程序',
  simulation: '喷淋仿真',
  coverage: '覆盖检查',
  store: '门店配置',
};

export function currentRoute(): Route {
  const raw = location.hash.replace(/^#\/?/, '') as Route;
  return ROUTES.includes(raw) ? raw : 'simulation';
}

export function navigate(route: Route): void {
  location.hash = `#/${route}`;
}

export function onRouteChange(fn: (r: Route) => void): () => void {
  const handler = () => fn(currentRoute());
  window.addEventListener('hashchange', handler);
  return () => window.removeEventListener('hashchange', handler);
}
