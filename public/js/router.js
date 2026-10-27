import { html } from './html.js';

let routes = [];
let cleanup = null;
let renderedKey = null;

export function setRoutes(list) {
  routes = list;
}

// Back/forward: re-render only when the page itself changed, not just the #anchor.
export function onPopState() {
  if (location.pathname + location.search !== renderedKey) render();
}

export function navigate(to, { replace = false } = {}) {
  const url = new URL(to, location.origin);
  if (url.origin !== location.origin) {
    location.href = to;
    return;
  }
  history[replace ? 'replaceState' : 'pushState'](null, '', url.pathname + url.search);
  render();
  if (!replace) window.scrollTo({ top: 0 });
}

// Each view mounts into <main> and may return a cleanup function.
export function render() {
  cleanup?.();
  cleanup = null;
  renderedKey = location.pathname + location.search;
  const main = document.getElementById('main');
  for (const route of routes) {
    const match = location.pathname.match(route.pattern);
    if (!match) continue;
    cleanup = route.view(main, match.slice(1), new URLSearchParams(location.search)) || null;
    document.dispatchEvent(new CustomEvent('routechange'));
    return;
  }
  main.innerHTML = String(html`<section class="page narrow"><div class="panel center-panel"><h1>Page not found</h1><p class="muted">That page doesn’t exist.</p><a class="btn btn-primary" href="/">Back to the board</a></div></section>`);
  document.dispatchEvent(new CustomEvent('routechange'));
}
