// About: the words live in /about.html, so they can be changed without touching any code.
import { html, raw } from '../html.js';
import { setTitle } from '../ui.js';

export function aboutView(main) {
  setTitle('About');
  let alive = true;
  main.innerHTML = String(html`<section class="page narrow about"><div class="loading-block"><span class="spinner"></span></div></section>`);

  fetch('/about.html')
    .then((res) => {
      if (!res.ok) throw new Error(`The About page answered ${res.status}`);
      return res.text();
    })
    .then((text) => {
      // It's the site's own file, so its HTML is used as written.
      if (alive) main.innerHTML = String(html`<section class="page narrow about">${raw(text)}</section>`);
    })
    .catch(() => {
      if (!alive) return;
      main.innerHTML = String(html`<section class="page narrow"><div class="panel center-panel"><h1>Can’t load this page</h1><p class="muted">Check your connection, then try again.</p><button type="button" class="btn btn-primary" data-action="reload">Try again</button></div></section>`);
    });

  return () => {
    alive = false;
  };
}
