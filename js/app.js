// app.js — hash router, shell chrome, boot.

import { loadCore, el, DATA_VERSION, subjectFromId } from './store.js';
import { renderHome } from './home.js';
import { renderExplore } from './explore.js';
import { renderDiagnose } from './diagnose.js';
import { renderPractice, renderMistakes } from './practice.js';

const view = document.getElementById('view');
let currentRender = 0;

const ROUTES = {
  '/': renderHome,
  '/explore': renderExplore,
  '/diagnose': renderDiagnose,
  '/practice': renderPractice,
  '/mistakes': renderMistakes,
};

const TITLES = {
  '/': '知识图谱',
  '/explore': '知识图谱 · 图谱',
  '/diagnose': '知识图谱 · 诊断',
  '/practice': '知识图谱 · 练习',
  '/mistakes': '知识图谱 · 错题本',
};

function parseHash() {
  let h = location.hash || '#/';
  if (!h.startsWith('#/')) {
    const id = decodeURIComponent(h.slice(1));
    if (id) return { redirect: id };
    return { path: '/', params: new URLSearchParams() };
  }
  const raw = h.slice(2);
  const qi = raw.indexOf('?');
  let path = qi >= 0 ? raw.slice(0, qi) : raw;
  path = ('/' + path).replace(/\/+/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  const params = new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : '');
  return { path, params };
}

function setActiveNav(path) {
  document.querySelectorAll('.nav a[data-nav]').forEach((a) => {
    if (a.dataset.nav === path) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
}

async function route() {
  const token = ++currentRender;
  let parsed = parseHash();

  if (parsed.redirect) {
    // legacy plain-hash links like #cnm_221
    const id = parsed.redirect;
    const { resolveAlias, core } = await import('./store.js');
    await loadCore().catch(() => {});
    const targets = resolveAlias(id);
    const realId = targets && targets.length ? targets[0] : id;
    const subj = core.byId.has(realId) ? subjectFromId(realId) : subjectFromId(id);
    location.replace(`#/explore?subject=${subj}&topic=${encodeURIComponent(realId)}`);
    return;
  }

  const { path, params } = parsed;
  const fn = ROUTES[path] || ROUTES['/'];
  setActiveNav(path);
  document.title = TITLES[path] || '知识图谱';

  if (!fn) { view.innerHTML = ''; return; }
  try {
    if (!fn.needsCore || fn.needsCore) await loadCore();
    if (token !== currentRender) return; // a newer navigation happened
    view.innerHTML = '';
    await fn(view, params, { isCurrent: () => token === currentRender });
    if (path !== '/explore') window.scrollTo(0, 0);
  } catch (err) {
    console.error(err);
    if (token !== currentRender) return;
    view.innerHTML = '';
    const box = el('div', 'empty');
    box.appendChild(el('p', '', '页面加载失败：' + (err && err.message ? err.message : String(err))));
    const b = el('button', 'btn', '重试');
    b.addEventListener('click', route);
    box.appendChild(b);
    view.appendChild(box);
  }
}

// ---------- network pill ----------
function updateNet() {
  const pill = document.getElementById('netpill');
  if (!pill) return;
  if (navigator.onLine) {
    pill.textContent = '在线';
    pill.classList.remove('off');
    pill.title = '网络已连接';
  } else {
    pill.textContent = '离线';
    pill.classList.add('off');
    pill.title = '离线模式：使用本机缓存的数据';
  }
}

function setFootVersion() {
  const f = document.getElementById('foot-version');
  if (f) f.textContent = `数据版本 ${DATA_VERSION.commit}（${DATA_VERSION.date}）`;
}

// ---------- boot ----------
window.addEventListener('hashchange', route);
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);

updateNet();
setFootVersion();
view.innerHTML = '<div class="loading"><span class="dot"></span>正在载入知识图谱…</div>';
loadCore().then(() => route()).catch((err) => {
  view.innerHTML = '';
  const box = el('div', 'empty');
  box.appendChild(el('p', '', '数据载入失败：' + (err && err.message ? err.message : String(err))));
  const b = el('button', 'btn', '重试');
  b.addEventListener('click', () => location.reload());
  box.appendChild(b);
  view.appendChild(box);
});

// service worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
      console.warn('SW registration failed', err);
    });
  });
}
