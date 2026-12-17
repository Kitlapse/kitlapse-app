import { getMeta, setMeta, requestPersistence, count } from './db.js';
import { esc, releasePhotoUrls } from './util.js';
import * as kits from './views/kits.js';
import * as paints from './views/paints.js';

export const APP_VERSION = '0.5.4';

const view = document.getElementById('view');
const title = document.getElementById('page-title');
const logo = document.getElementById('brand-logo');

const placeholder = (heading, text) => v => {
  v.innerHTML = `<div class="empty"><h2>${esc(heading)}</h2><p>${esc(text)}</p></div>`;
};

// Each route: tab it belongs to, title, and a render(view, param) function.
// render may return { title } to override the title (e.g. "Edit kit").
const routes = {
  kits:   { title: 'Kits', render: (v, id) => id ? kits.renderForm(v, id) : kits.renderList(v) },
  paints: { title: 'Paints', render: (v, id) => id ? paints.renderForm(v, id) : paints.renderList(v) },
  tools:  { title: 'Tools', render: placeholder('No tools yet', 'Your tools list will live here. Coming in step 1f.') },
  costs:  { title: 'Costs', render: placeholder('Nothing to total yet', 'Spending by kit and by month will appear here. Coming in step 1c.') },
  settings: { title: 'Settings', render: renderSettings },
};

async function renderSettings(v) {
  const opens = (await getMeta('openCount')) || 0;
  const firstOpened = await getMeta('firstOpened');
  const persisted = navigator.storage && navigator.storage.persisted
    ? await navigator.storage.persisted() : null;
  const standalone = window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true;
  const kitCount = await count('kits');
  const paintCount = await count('paints');

  const yesNo = (val, yes, no) => val ? `<span class="ok">${yes}</span>` : `<span class="bad">${no}</span>`;

  v.innerHTML = `
    <section class="card">
      <h2>Storage check</h2>
      <div class="row"><span class="label">Times opened</span><span>${opens}</span></div>
      <div class="row"><span class="label">First opened</span><span>${firstOpened ? new Date(firstOpened).toLocaleString('en-GB') : '-'}</span></div>
      <div class="row"><span class="label">Kits stored</span><span>${kitCount}</span></div>
      <div class="row"><span class="label">Paints stored</span><span>${paintCount}</span></div>
      <div class="row"><span class="label">Protected storage</span><span>${persisted === null ? 'Not supported' : yesNo(persisted, 'Yes', 'No')}</span></div>
      <p class="small">"Times opened" should go up by one each time you close and reopen the app. If it does, data is being saved on your phone.</p>
    </section>
    <section class="card">
      <h2>App</h2>
      <div class="row"><span class="label">Running from home screen</span><span>${yesNo(standalone, 'Yes', 'No, in browser')}</span></div>
      <div class="row"><span class="label">Version</span><span>${APP_VERSION}</span></div>
    </section>
    <section class="card">
      <h2>Intro</h2>
      <label class="switch-row"><span>Play KITLAPSE intro when the app opens</span>
        <input type="checkbox" id="intro-toggle" ${localStorage.getItem('introOff') === '1' ? '' : 'checked'}></label>
    </section>
    <section class="card">
      <h2>Screen</h2>
      <label class="switch-row"><span>Full-screen fix (try this if there's a black strip under the tab bar; turn it off again if the tab bar goes missing)</span>
        <input type="checkbox" id="fullfix-toggle" ${localStorage.getItem('fullFix') === '1' ? 'checked' : ''}></label>
      ${screenReadout().map(([k, v]) => `<div class="row"><span class="label">${esc(k)}</span><span>${esc(v)}</span></div>`).join('')}
      <p class="small">If the black strip is still there, send a screenshot of this section.</p>
    </section>
    <section class="card">
      <h2>Backup</h2>
      <p class="small">Export and import will be added in step 1g.</p>
    </section>`;
  v.querySelector('#fullfix-toggle').addEventListener('change', e => {
    if (e.target.checked) localStorage.setItem('fullFix', '1'); else localStorage.removeItem('fullFix');
    applyViewportFix();
    setTimeout(() => render().catch(showError), 300); // refresh the readout
  });
  v.querySelector('#intro-toggle').addEventListener('change', e => {
    if (e.target.checked) localStorage.removeItem('introOff');
    else localStorage.setItem('introOff', '1');
  });
}

async function render() {
  const [key, param] = location.hash.replace(/^#\/?/, '').split('/').map(decodeURIComponent);
  const tab = routes[key] ? key : 'kits';
  const route = routes[tab];

  releasePhotoUrls();
  document.querySelectorAll('.tabbar a').forEach(a =>
    a.classList.toggle('active', a.dataset.tab === tab));

  const result = await route.render(view, param);
  const pageTitle = (result && result.title) || route.title;
  title.textContent = pageTitle;
  // Home page (kit list) shows the full KITLAPSE logo in place of the title.
  const home = tab === 'kits' && !param;
  logo.hidden = !home;
  title.hidden = home;
  document.title = `${pageTitle} · Kitlapse`;
  view.scrollTop = 0;
}

document.getElementById('settings-btn').addEventListener('click', () => {
  location.hash = location.hash === '#/settings' ? '#/kits' : '#/settings';
});
window.addEventListener('hashchange', () => render().catch(showError));

function showError(err) {
  view.innerHTML = `<div class="empty"><h2>Something went wrong</h2><p>${esc(err.message || err)}</p></div>`;
}

// Intro video shown over the app while it loads. It goes away when the video
// ends, when tapped, or after 7 seconds if the video can't play (e.g. offline).
function setupSplash() {
  const splash = document.getElementById('splash');
  if (!splash) return;
  const video = splash.querySelector('video');
  let gone = false;
  const close = () => {
    if (gone) return;
    gone = true;
    splash.classList.add('hide');
    setTimeout(() => splash.remove(), 450);
  };
  // Play the 6 s animation at double speed, so it lasts about 3 s.
  const SPEED = 2;
  const setSpeed = () => { video.defaultPlaybackRate = SPEED; video.playbackRate = SPEED; };
  setSpeed();
  video.addEventListener('loadedmetadata', setSpeed);
  video.addEventListener('play', setSpeed);

  // Tagline follows the video's own clock (in seconds of the original video),
  // so it only shows while the logo is on screen, however late playback starts.
  const tagline = splash.querySelector('.intro-tagline');
  const fade = t => t < 2.9 || t > 5.9 ? 0
    : t < 3.5 ? (t - 2.9) / 0.6
    : t < 5.2 ? 1
    : (5.9 - t) / 0.7;
  const tick = () => {
    if (gone) return;
    if (tagline) tagline.style.opacity = (0.75 * fade(video.currentTime)).toFixed(3);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  splash.addEventListener('click', close);
  video.addEventListener('ended', close);
  video.addEventListener('error', close);
  setTimeout(close, 5000);
  const p = video.play();
  if (p && p.catch) p.catch(close);
}

// ---- Black strip under the tab bar (iOS 26/27 home-screen apps) ----
// iOS can make a home-screen app's window shorter than the screen, leaving a
// black strip at the bottom that the app can't paint. When that happens the
// tab bar's home-indicator padding is wasted, so it's trimmed (class vp-short).
// The optional "Full-screen fix" stretches the app to the full screen height.
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
function cssPx(value) {
  const probe = document.createElement('div');
  probe.style.cssText = `position:fixed;left:-9999px;top:0;width:1px;height:${value}`;
  document.body.append(probe);
  const h = probe.getBoundingClientRect().height;
  probe.remove();
  return Math.round(h);
}
function applyViewportFix() {
  const root = document.documentElement;
  const fix = localStorage.getItem('fullFix') === '1';
  root.classList.toggle('vp-fix', fix);
  root.style.setProperty('--full-h', `${Math.max(screen.width, screen.height)}px`);
  const portraitScreen = window.innerWidth < window.innerHeight ? Math.max(screen.width, screen.height) : Math.min(screen.width, screen.height);
  const short = isStandalone() && !fix && portraitScreen - window.innerHeight > 20;
  root.classList.toggle('vp-short', short);
}
function screenReadout() {
  const vv = window.visualViewport;
  return [
    ['Screen (iOS)', `${screen.width} × ${screen.height}`],
    ['App window', `${window.innerWidth} × ${window.innerHeight}`],
    ['Visible area', vv ? `${Math.round(vv.width)} × ${Math.round(vv.height)}` : '-'],
    ['100vh / dvh / lvh', `${cssPx('100vh')} / ${cssPx('100dvh')} / ${cssPx('100lvh')}`],
    ['Safe area top / bottom', `${cssPx('env(safe-area-inset-top)')} / ${cssPx('env(safe-area-inset-bottom)')}`],
    ['Strip trim active', document.documentElement.classList.contains('vp-short') ? 'Yes' : 'No'],
  ];
}

// iPhone: when the keyboard opens, iOS shifts the whole page up to keep the
// box you're typing in visible, and doesn't always shift it back when the
// keyboard closes, leaving the tab bar stranded with a gap under it. When
// typing ends (and no other box has taken over), put the page back.
function fixKeyboardShift() {
  const reset = () => {
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return; // moved to another box
    if (window.scrollY || document.documentElement.scrollTop || document.body.scrollTop) {
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  };
  document.addEventListener('focusout', () => setTimeout(reset, 120));
  if (window.visualViewport) {
    let lastHeight = window.visualViewport.height;
    window.visualViewport.addEventListener('resize', () => {
      const h = window.visualViewport.height;
      if (h > lastHeight) setTimeout(reset, 120); // keyboard went away
      lastHeight = h;
    });
  }
}

async function start() {
  applyViewportFix();
  window.addEventListener('resize', applyViewportFix);
  fixKeyboardShift();
  setupSplash();
  // Count app opens, so we can confirm storage survives closing the app.
  await setMeta('openCount', ((await getMeta('openCount')) || 0) + 1);
  if (!(await getMeta('firstOpened'))) await setMeta('firstOpened', Date.now());
  requestPersistence().catch(() => {});
  await render();

  if ('serviceWorker' in navigator) {
    // When a new version has been installed, reload once so it shows straight away.
    const hadController = !!navigator.serviceWorker.controller;
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloaded) { reloaded = true; location.reload(); }
    });
    const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
      .catch(err => { console.warn('Offline support unavailable', err); return null; });
    // iPhone keeps home screen apps paused in the background, so also look for
    // updates whenever the app is brought back to the front.
    if (reg) document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') reg.update().catch(() => {});
    });
  }
}

start().catch(showError);
