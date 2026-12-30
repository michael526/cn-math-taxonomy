// app.js — hash router, shell chrome, boot.

import { loadCore, el, DATA_VERSION, subjectFromId, toast } from './store.js';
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

// ---------- theme (light / dark, remembers the user's choice) ----------
const THEME_KEY = 'kg.theme.v1';
const darkMQ = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function savedTheme() {
  try {
    const t = JSON.parse(localStorage.getItem(THEME_KEY));
    return t === 'light' || t === 'dark' ? t : null;
  } catch { return null; }
}
function effectiveTheme() {
  const t = savedTheme();
  if (t) return t;
  return darkMQ && darkMQ.matches ? 'dark' : 'light';
}
function applyTheme() {
  const t = savedTheme();
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const eff = effectiveTheme();
  const btn = document.getElementById('themebtn');
  if (btn) {
    const label = eff === 'dark' ? '切换到浅色主题' : '切换到深色主题';
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }
  const meta = document.getElementById('meta-theme');
  if (meta) meta.setAttribute('content', eff === 'dark' ? '#0f1918' : '#f4f6f1');
}
function initTheme() {
  applyTheme();
  const btn = document.getElementById('themebtn');
  if (btn) btn.addEventListener('click', () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(THEME_KEY, JSON.stringify(next)); } catch { /* ignore */ }
    applyTheme();
    toast(next === 'dark' ? '已切换到深色主题' : '已切换到浅色主题');
  });
  if (darkMQ && darkMQ.addEventListener) darkMQ.addEventListener('change', () => applyTheme());
}

// ---------- boot ----------
window.addEventListener('hashchange', route);
window.addEventListener('online', updateNet);
window.addEventListener('offline', updateNet);

initTheme();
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
