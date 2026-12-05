import './styles.css';
import { currentRoute, navigate, onRouteChange, ROUTE_LABELS, type Route } from './app/router';
import { store } from './app/store';
import { h, mount } from './app/dom';
import { renderVehiclesPage } from './pages/vehicles';
import { renderRackPage } from './pages/rack';
import { renderProgramPage } from './pages/program';
import { renderSimulationPage } from './pages/simulation';
import { renderCoveragePage } from './pages/coverage';
import { renderStorePage } from './pages/store';

const ORDER: Route[] = ['vehicles', 'rack', 'program', 'simulation', 'coverage', 'store'];

async function main(): Promise<void> {
  await store.init();
  const app = document.getElementById('app')!;
  const nav = h('nav', { class: 'tabs' });
  const view = h('main', { class: 'page' });
  const header = h('header', { class: 'topbar' }, [
    h('div', { class: 'brand' }, [
      document.createTextNode('隧道洗车机喷淋覆盖仿真'),
      h('small', { text: 'TypeScript · WebGL2 · 同源自研几何' }),
    ]),
    nav,
  ]);
  app.replaceChildren(header, view);

  const renderNav = (route: Route) => {
    mount(
      nav,
      h('span', { style: 'display:contents' },
        ORDER.map((r) =>
          h(
            'a',
            {
              class: r === route ? 'active' : '',
              onClick: () => navigate(r),
              text: ROUTE_LABELS[r],
            },
          ),
        ),
      ),
    );
  };

  const renderRoute = (route: Route) => {
    renderNav(route);
    const s = store.get();
    switch (route) {
      case 'vehicles':
        renderVehiclesPage(view, s);
        break;
      case 'rack':
        renderRackPage(view, s);
        break;
      case 'program':
        renderProgramPage(view, s);
        break;
      case 'simulation':
        renderSimulationPage(view, s);
        break;
      case 'coverage':
        renderCoveragePage(view, s);
        break;
      case 'store':
        renderStorePage(view, s);
        break;
    }
  };

  onRouteChange((r) => renderRoute(r));
  store.subscribe(() => renderRoute(currentRoute()));
  if (!location.hash) location.hash = '#/simulation';
  renderRoute(currentRoute());
}

main().catch((err) => {
  document.getElementById('app')!.innerHTML =
    `<div class="boot">启动失败: ${String(err?.message ?? err)}</div>`;
  console.error(err);
});
