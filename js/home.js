// home.js — landing page: hero, subject switcher, stats, bookshelf.

import {
  SUBJECTS, SUBJECT_MAP, subjectName, core, booksOf, STAGE_NAMES,
  getPreferredSubject, setPreferredSubject, lsGet, el, fmtDate, stageOf,
} from './store.js';

const STAGE_VAR = ['var(--s1)', 'var(--s2)', 'var(--s3)'];

function bookSub(book, subject) {
  if (book.special) return '编程闯关 · 10 关';
  if (subject === 'ai_literacy') return '';
  if (book.stage === 2) return '';
  if (book.semesters.includes('全')) return '全一册';
  if (book.semesters.includes('上') && book.semesters.includes('下')) return '上册 · 下册';
  if (book.semesters.includes('上')) return '上册';
  if (book.semesters.includes('下')) return '下册';
  return '';
}

function savedSessions() {
  const out = [];
  for (const s of SUBJECTS) {
    const sess = lsGet('kg.diagnose.' + s.code + '.v1', null);
    if (sess && sess.subject === s.code) out.push(sess);
  }
  out.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  return out;
}

export function renderHome(view, params) {
  let subj = params.get('subject');
  if (!SUBJECT_MAP.has(subj)) subj = getPreferredSubject();
  else setPreferredSubject(subj);

  const stats = core.stats.subjects[subj] || { topics: 0, deps: 0, questions: 0, standards: 0 };
  const total = core.stats.total;

  // ---- hero ----
  const hero = el('section', 'home-hero');
  const heroL = el('div');
  heroL.appendChild(el('p', 'kicker', `中小学 · 高中 · ${SUBJECTS.length} 个学科 · ${total.topics.toLocaleString()} 个知识点`));
  const h1 = el('h1');
  h1.innerHTML = '顺着先修关系，<br>找到真正<em>卡住你的那一步</em>。';
  heroL.appendChild(h1);
  heroL.appendChild(el('p', 'lede',
    '一个知识点学不会，问题常出在更早的地方。选一个知识点做几道题，它会沿着先修关系一路回溯，找到根因和该补的学习路径。数据全部离线可用。'));
  const cta = el('div', 'home-cta');
  const b1 = el('a', 'btn primary', '开始诊断');
  b1.href = `#/diagnose?subject=${subj}`;
  const b2 = el('a', 'btn', '浏览知识图谱');
  b2.href = `#/explore?subject=${subj}`;
  cta.appendChild(b1); cta.appendChild(b2);
  heroL.appendChild(cta);
  hero.appendChild(heroL);
  view.appendChild(hero);

  // ---- stats strip (current subject) ----
  const strip = el('div', 'statstrip');
  const stats4 = [
    ['知识点', stats.topics, `当前学科：${subjectName(subj)}`],
    ['先修关系', stats.deps, '知识点的前置依赖'],
    ['题目', stats.questions, '覆盖本学科全部知识点'],
    ['课标条目', stats.standards, '对齐国家课程标准'],
  ];
  for (const [lab, num, title] of stats4) {
    const s = el('div', 'stat');
    s.title = title;
    s.appendChild(el('div', 'num', Number(num).toLocaleString()));
    s.appendChild(el('div', 'lab', lab));
    strip.appendChild(s);
  }
  view.appendChild(strip);

  // ---- subject switcher ----
  const subjSec = el('section', 'home-subjects');
  const sh = el('div', 'section-head');
  sh.appendChild(el('h2', '', '选择学科'));
  sh.appendChild(el('span', 'sub', `共 ${SUBJECTS.length} 个学科，当前统计为「${subjectName(subj)}」`));
  subjSec.appendChild(sh);
  const chips = el('div', 'chiprow');
  for (const s of SUBJECTS) {
    const c = el('button', 'chip');
    c.type = 'button';
    c.setAttribute('aria-pressed', s.code === subj ? 'true' : 'false');
    c.appendChild(el('span', 'glyph', s.glyph));
    c.appendChild(document.createTextNode(s.name));
    c.addEventListener('click', () => {
      setPreferredSubject(s.code);
      history.replaceState(null, '', `#/?subject=${s.code}`);
      view.innerHTML = '';
      renderHome(view, new URLSearchParams({ subject: s.code }));
    });
    chips.appendChild(c);
  }
  subjSec.appendChild(chips);
  view.appendChild(subjSec);

  // ---- resume / mistakes ----
  const sessions = savedSessions();
  const mistakes = lsGet('kg.mistakes.v1', []);
  if (sessions.length || (mistakes && mistakes.length)) {
    const sec = el('section', 'home-section');
    const h = el('div', 'section-head');
    h.appendChild(el('h2', '', '继续上次'));
    sec.appendChild(h);
    const row = el('div', 'home-last');
    for (const sess of sessions.slice(0, 3)) {
      const done = Object.keys(sess.status || {}).length;
      const a = el('a', 'btn');
      a.href = `#/diagnose?subject=${sess.subject}`;
      const verb = sess.finished ? '查看结果' : '继续诊断';
      a.textContent = `${verb}：${subjectName(sess.subject)} · ${sess.scopeLabel || '诊断'}（${fmtDate(sess.startedAt)} · 已测 ${done} 个知识点）`;
      row.appendChild(a);
    }
    if (mistakes && mistakes.length) {
      const a = el('a', 'btn');
      a.href = '#/mistakes';
      a.textContent = `错题本（${mistakes.length} 题）`;
      row.appendChild(a);
    }
    sec.appendChild(row);
    view.appendChild(sec);
  }

  // ---- bookshelf ----
  const books = booksOf(subj);
  const shelfSec = el('section', 'home-section');
  const sh2 = el('div', 'section-head');
  sh2.appendChild(el('h2', '', `按年级进入 · ${subjectName(subj)}`));
  sh2.appendChild(el('span', 'sub', '点开一册书，查看其中的知识点和先修关系'));
  shelfSec.appendChild(sh2);

  const stageOrder = subj === 'coding' ? [1] : [0, 1, 2];
  for (const st of stageOrder) {
    const list = books.filter((b) => b.stage === st);
    if (!list.length) continue;
    const wrap = el('div', 'shelf-stage');
    const head = el('div', 'shelf-stage-head');
    const bar = el('span', 'bar');
    bar.style.background = STAGE_VAR[st];
    head.appendChild(bar);
    head.appendChild(el('h3', 'serif', subj === 'coding' ? '编程闯关' : STAGE_NAMES[st]));
    head.appendChild(el('span', 'count', `${list.reduce((a, b) => a + b.count, 0)} 个知识点`));
    wrap.appendChild(head);

    const shelf = el('div', 'shelf');
    for (const book of list) {
      const a = el('a', `book s${st}`);
      a.href = book.grade != null
        ? `#/explore?subject=${subj}&grade=${book.grade}`
        : `#/explore?subject=${subj}`;
      a.appendChild(el('div', 'btitle', book.title));
      const sub = bookSub(book, subj);
      if (sub) a.appendChild(el('div', 'bsub', sub));
      a.appendChild(el('div', 'bcount', `${book.count} 个知识点`));
      shelf.appendChild(a);
    }
    wrap.appendChild(shelf);
    shelfSec.appendChild(wrap);
  }
  view.appendChild(shelfSec);
}
