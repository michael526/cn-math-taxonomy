// diagnose.js — adaptive prerequisite diagnosis: session engine, start page, quiz, results.

import {
  SUBJECTS, SUBJECT_MAP, subjectName, core, stageOf, STAGE_NAMES, bookName,
  getPreferredSubject, setPreferredSubject, booksOf, topicsForGradeSemester,
  loadQuestions, resolveAlias, subjectFromId, el, lsGet, lsSet, lsRemove, fmtDate,
} from './store.js';
import { buildQuestionCard, checkAnswer, expectedText, correctChoiceKey } from './quiz.js';

const SESSION_KEY = (s) => `kg.diagnose.${s}.v1`;

function loadSession(subject) {
  const s = lsGet(SESSION_KEY(subject), null);
  return s && s.v === 1 && s.subject === subject ? s : null;
}
function saveSession(s) {
  s.updatedAt = Date.now();
  lsSet(SESSION_KEY(s.subject), s);
}

// ---------- session engine ----------
function newSession(subject, targets, scopeLabel) {
  return {
    v: 1, subject, scopeLabel, targets: targets.slice(),
    queue: targets.slice().reverse(), status: {}, asked: {}, log: [],
    current: null, finished: false, startedAt: Date.now(), updatedAt: Date.now(),
  };
}

function pickQuestion(sess, topicId, qByTopic, round) {
  const list = qByTopic.get(topicId) || [];
  if (!list.length) return null;
  const asked = sess.asked[topicId] || [];
  let cands = list.filter((q) => !asked.includes(q.id));
  if (!cands.length) {
    // all used already — allow repeats, but avoid the most recent if possible
    const last = asked[asked.length - 1];
    cands = list.filter((q) => q.id !== last);
    if (!cands.length) cands = list.slice();
  }
  const rank = (q) => {
    const d = { basic: 0, standard: 1, advanced: 2, challenge: 3 }[q.difficulty] ?? 1;
    if (round === 0) {
      const isQ1 = /_q1$/.test(q.id) ? 0 : 1;
      return (q.difficulty === 'basic' ? 0 : 10) + isQ1 * 2 + d * 0.01;
    }
    return d;
  };
  return [...cands].sort((a, b) => rank(a) - rank(b))[0] || null;
}

function prepareNext(sess, qByTopic) {
  while (!sess.current) {
    let tid = null;
    while (sess.queue.length) {
      const c = sess.queue.pop();
      if (!sess.status[c] && core.byId.has(c)) { tid = c; break; }
    }
    if (tid == null) { sess.finished = true; break; }
    const q = pickQuestion(sess, tid, qByTopic, 0);
    if (!q) continue;
    if (!sess.asked[tid]) sess.asked[tid] = [];
    sess.current = { topicId: tid, qId: q.id };
  }
}

function finalizeTopic(sess, topicId, status, qByTopic) {
  sess.status[topicId] = status;
  if (status !== 'mastered') {
    const pre = core.prereqs.get(topicId) || [];
    // soft first, hard last — stack (pop) pops hard first
    for (let i = pre.length - 1; i >= 0; i--) {
      const pid = pre[i].id;
      if (sess.status[pid]) continue;
      if (sess.queue.includes(pid)) continue;
      if (pid === topicId) continue;
      sess.queue.push(pid);
    }
  }
  sess.current = null;
  prepareNext(sess, qByTopic);
}

function givenText(q, given) {
  if (q.type === 'choice') {
    const c = (q.choices || []).find((x) => x.key === given);
    return c ? `${c.key}. ${c.text}` : String(given);
  }
  if (q.type === 'self') return given === '__self_right__' ? '我答对了' : '我答错了';
  return String(given);
}

// ---------- results computation ----------
function computeResults(sess) {
  const status = sess.status || {};
  const weak = []; const shaky = []; const mastered = [];
  for (const [id, st] of Object.entries(status)) {
    if (!core.byId.has(id)) continue;
    if (st === 'weak') weak.push(id);
    else if (st === 'shaky') shaky.push(id);
    else if (st === 'mastered') mastered.push(id);
  }
  const weakSet = new Set(weak);
  const roots = weak.filter((id) => {
    const pre = core.prereqs.get(id) || [];
    return !pre.some((p) => weakSet.has(p.id));
  });
  // topological order of weak topics (prerequisites first)
  const indeg = new Map();
  const children = new Map();
  for (const id of weak) indeg.set(id, 0);
  for (const id of weak) {
    for (const p of core.prereqs.get(id) || []) {
      if (weakSet.has(p.id)) {
        indeg.set(id, (indeg.get(id) || 0) + 1);
        if (!children.has(p.id)) children.set(p.id, []);
        children.get(p.id).push(id);
      }
    }
  }
  const cmp = (a, b) => {
    const ta = core.byId.get(a); const tb = core.byId.get(b);
    return (ta.grade - tb.grade) || String(ta.name).localeCompare(String(tb.name), 'zh');
  };
  const ready = weak.filter((id) => (indeg.get(id) || 0) === 0).sort(cmp);
  const order = [];
  while (ready.length) {
    const id = ready.shift();
    order.push(id);
    for (const ch of children.get(id) || []) {
      indeg.set(ch, indeg.get(ch) - 1);
      if (indeg.get(ch) === 0) { ready.push(ch); ready.sort(cmp); }
    }
  }
  for (const id of weak) if (!order.includes(id)) order.push(id);
  // direct weak dependents for "supports" text
  const supports = new Map();
  for (const id of weak) {
    const out = [];
    for (const d of core.dependents.get(id) || []) {
      if (weakSet.has(d.id)) out.push(d.id);
    }
    supports.set(id, out);
  }
  return { weak, shaky, mastered, roots, order, supports };
}

// ---------- page ----------
export async function renderDiagnose(view, params) {
  let subject = params.get('subject');
  if (!SUBJECT_MAP.has(subject)) subject = getPreferredSubject();
  else setPreferredSubject(subject);

  let qByTopic = new Map();
  let qById = new Map();
  async function ensureQuestions(subj) {
    const data = await loadQuestions(subj);
    qByTopic = data.byTopic;
    qById = new Map(data.list.map((q) => [q.id, q]));
    return data;
  }

  function go(subj, extra = '') {
    location.hash = `#/diagnose?subject=${subj}${extra}`;
  }

  // ---------- start page ----------
  function renderStart() {
    view.innerHTML = '';
    const wrap = el('div', 'diag-start');

    const head = el('div', 'pagehead');
    head.appendChild(el('h1', '', '诊断：找到真正卡住你的那一步'));
    head.appendChild(el('p', 'lede',
      '选一个知识点或一整册书开始做题。每个知识点最多 2 题；答错就沿着先修关系往回查，直到找到最底层的问题，再给出该补的学习路径。'));
    wrap.appendChild(head);

    // subject chips
    const chips = el('div', 'chiprow');
    for (const s of SUBJECTS) {
      const c = el('button', 'chip');
      c.type = 'button';
      c.setAttribute('aria-pressed', s.code === subject ? 'true' : 'false');
      c.appendChild(el('span', 'glyph', s.glyph));
      c.appendChild(document.createTextNode(s.name));
      c.addEventListener('click', () => go(s.code));
      chips.appendChild(c);
    }
    wrap.appendChild(chips);

    // resume banner
    const saved = loadSession(subject);
    if (saved) {
      const banner = el('div', 'diag-resume');
      banner.style.marginTop = '16px';
      const txt = el('div', 'txt');
      const tested = Object.keys(saved.status || {}).length;
      txt.innerHTML = `<b>上次诊断：${saved.scopeLabel || '未命名'}</b><br><span class="small muted">${fmtDate(saved.startedAt)} · ${saved.finished ? '已完成' : '进行中'} · 已测 ${tested} 个知识点 · 已答 ${(saved.log || []).length} 题</span>`;
      banner.appendChild(txt);
      const b1 = el('button', 'btn primary', saved.finished ? '查看上次结果' : '继续诊断');
      b1.type = 'button';
      b1.addEventListener('click', () => openSession(saved));
      const b2 = el('button', 'btn small', '清除');
      b2.type = 'button';
      b2.addEventListener('click', () => { lsRemove(SESSION_KEY(subject)); renderStart(); });
      banner.appendChild(b1);
      banner.appendChild(b2);
      wrap.appendChild(banner);
    }

    // search
    const search = el('div', 'diag-search');
    search.style.marginTop = '18px';
    const input = el('input');
    input.type = 'search';
    input.placeholder = `搜索「${subjectName(subject)}」知识点，直接诊断它…`;
    input.setAttribute('aria-label', '搜索知识点并诊断');
    search.appendChild(input);
    wrap.appendChild(search);
    const results = el('div', 'diag-search-results');
    results.hidden = true;
    wrap.appendChild(results);
    function runSearch() {
      const q = input.value.trim().toLowerCase();
      results.innerHTML = '';
      if (!q) { results.hidden = true; return; }
      const list = (core.bySubject.get(subject) || []).filter((t) =>
        `${t.name} ${t.chapter || ''} ${t.description || ''}`.toLowerCase().includes(q)).slice(0, 30);
      results.hidden = false;
      if (!list.length) { results.appendChild(el('div', 'empty', '没有找到相关知识点')); return; }
      for (const t of list) {
        const b = el('button', 'rel');
        b.type = 'button';
        const top = el('span', 'rel-top');
        top.appendChild(el('span', '', t.name));
        const st = stageOf(t.grade);
        top.appendChild(el('span', 'tag s' + st, bookName(subject, t.grade)));
        top.appendChild(el('span', 'tag', t.domain || ''));
        b.appendChild(top);
        b.addEventListener('click', () => startNew(subject, [t.id], `「${t.name}」`));
        results.appendChild(b);
      }
    }
    input.addEventListener('input', runSearch);

    // scope list by book
    const scope = el('div', 'diag-scope');
    scope.style.marginTop = '22px';
    const sh = el('div', 'section-head');
    sh.appendChild(el('h2', '', '按册次整体诊断'));
    sh.appendChild(el('span', 'sub', '按一册书从上到下逐点筛查，可随时结束'));
    scope.appendChild(sh);

    const books = booksOf(subject);
    for (const book of books) {
      const row = el('div', 'scope-book');
      row.appendChild(el('span', 'sname', book.title));
      row.appendChild(el('span', 'scount', `${book.count} 个知识点`));
      const btns = el('span', 'sbtns');
      const mk = (label, sems, labelSuffix) => {
        const b = el('button', 'btn small');
        b.type = 'button';
        b.textContent = label;
        b.addEventListener('click', () => {
          let targets;
          if (book.special) targets = book.topics.map((t) => t.id);
          else if (sems === null) targets = book.topics.map((t) => t.id);
          else targets = book.topics.filter((t) => sems.includes(t.semester)).map((t) => t.id);
          const sc = `${book.title}${labelSuffix || ''}`;
          startNew(subject, targets, sc);
        });
        btns.appendChild(b);
      };
      if (book.special || book.semesters.length <= 1) {
        mk(book.special ? '开始整册诊断' : '整册诊断', null, '');
      } else {
        if (book.semesters.includes('上')) mk('上册', ['上'], ' 上册');
        if (book.semesters.includes('下')) mk('下册', ['下'], ' 下册');
        if (book.semesters.includes('上') && book.semesters.includes('下')) mk('整年级', null, ' 整年级');
        if (book.semesters.includes('全')) mk('全一册', ['全'], ' 全一册');
      }
      row.appendChild(btns);
      scope.appendChild(row);
    }
    wrap.appendChild(scope);
    view.appendChild(wrap);
  }

  // ---------- session ----------
  let sess = null;

  function startNew(subj, targets, scopeLabel) {
    // replacing an unfinished session is explicit: the user just chose a new scope
    sess = newSession(subj, targets, scopeLabel);
    prepareNext(sess, qByTopicFor(subj));
    saveSession(sess);
    if (sess.subject !== subject) { subject = sess.subject; }
    openSession(sess);
  }

  function qByTopicFor(subj) {
    return subj === subject ? qByTopic : new Map();
  }

  function openSession(s) {
    sess = s;
    subject = s.subject;
    renderSession();
  }

  function testCount() { return Object.keys(sess.status || {}).length; }

  function renderSession() {
    view.innerHTML = '';
    if (sess.finished) { renderResults(); return; }
    if (!sess.current) { prepareNext(sess, qByTopic); saveSession(sess); if (sess.finished) { renderResults(); return; } }

    const wrap = el('div', 'diag-stage');
    const top = el('div', 'diag-top');
    top.appendChild(el('span', 'scope', sess.scopeLabel || '诊断'));
    const answered = (sess.log || []).length;
    const progEl = el('span', 'prog', `已测 ${testCount()} 个知识点 · 已答 ${answered} 题`);
    top.appendChild(progEl);
    const endBtn = el('button', 'btn small', '结束并看结果');
    endBtn.type = 'button';
    endBtn.addEventListener('click', () => {
      sess.finished = true;
      saveSession(sess);
      renderResults();
    });
    top.appendChild(endBtn);
    wrap.appendChild(top);

    const bar = el('div', 'diag-progressbar');
    const fill = el('i');
    const pending = sess.queue.length + (sess.current ? 1 : 0);
    const pct = Math.max(4, Math.round(answered / Math.max(1, answered + pending) * 100));
    fill.style.width = Math.min(100, pct) + '%';
    bar.appendChild(fill);
    wrap.appendChild(bar);

    const cur = sess.current;
    const q = qById.get(cur.qId);
    const topic = core.byId.get(cur.topicId);
    if (!q || !topic) { // defensive: skip a broken question
      sess.current = null; prepareNext(sess, qByTopic); saveSession(sess); renderSession(); return;
    }

    const ctx = el('div', 'qmeta');
    ctx.style.marginBottom = '8px';
    ctx.appendChild(el('span', 'muted', `第 ${answered + 1} 题 · 知识点「${topic.name}」`));
    const stTag = el('span', 'tag s' + stageOf(topic.grade), bookName(sess.subject, topic.grade));
    ctx.appendChild(stTag);
    wrap.appendChild(ctx);

    const card = buildQuestionCard(q, {
      onSubmit: (given) => {
        const res = checkAnswer(q, given);
        const round = (sess.asked[cur.topicId] || []).length + 1;
        sess.asked[cur.topicId] = [...(sess.asked[cur.topicId] || []), q.id];
        sess.log.push({ topicId: cur.topicId, qId: q.id, correct: !!res.correct, at: Date.now() });
        if (round === 1) {
          if (res.correct) {
            // need a second question
            const q2 = pickQuestion(sess, cur.topicId, qByTopic, 1);
            if (q2 && q2.id !== q.id) { sess.current = { topicId: cur.topicId, qId: q2.id }; }
            else { finalizeTopic(sess, cur.topicId, 'mastered', qByTopic); }
          } else {
            finalizeTopic(sess, cur.topicId, 'weak', qByTopic);
          }
        } else {
          finalizeTopic(sess, cur.topicId, res.correct ? 'mastered' : 'shaky', qByTopic);
        }
        saveSession(sess);
        progEl.textContent = `已测 ${testCount()} 个知识点 · 已答 ${(sess.log || []).length} 题`;
        const pend2 = sess.queue.length + (sess.current ? 1 : 0);
        const total2 = Math.max(1, (sess.log || []).length + pend2);
        fill.style.width = Math.min(100, Math.max(4, Math.round((sess.log || []).length / total2 * 100))) + '%';
        return { correct: !!res.correct, givenText: givenText(q, given) };
      },
      onNext: () => {
        renderSession();
      },
      nextLabel: sess.finished ? '查看结果' : '下一题',
    });
    wrap.appendChild(card.el);
    view.appendChild(wrap);
  }

  function topicMetaLine(t) {
    return `${bookName(sess.subject, t.grade)} · ${t.chapter || ''}`;
  }

  function resTopicRow(id, { showStrengthen } = {}) {
    const t = core.byId.get(id);
    const row = el('div', 'res-topic');
    const nameBtn = el('button', 'rt-name', t.name);
    nameBtn.type = 'button';
    nameBtn.addEventListener('click', () => { location.hash = `#/explore?subject=${sess.subject}&topic=${encodeURIComponent(id)}`; });
    row.appendChild(nameBtn);
    row.appendChild(el('span', 'rt-meta', topicMetaLine(t)));
    row.appendChild(el('span', 'spacer'));
    if (showStrengthen && showStrengthen.length) {
      const s = el('span', 'rt-meta', '支撑：' + showStrengthen.map((x) => core.byId.get(x).name).join('、'));
      row.appendChild(s);
    }
    return row;
  }

  function renderResults() {
    view.innerHTML = '';
    const R = computeResults(sess);
    const wrap = el('div', 'diag-results');

    const head = el('div', 'pagehead');
    head.appendChild(el('h1', '', '诊断结果'));
    head.appendChild(el('p', 'lede', `${subjectName(sess.subject)} · ${sess.scopeLabel || ''} · ${fmtDate(sess.startedAt)} · 共答 ${(sess.log || []).length} 题`));
    wrap.appendChild(head);

    const strip = el('div', 'res-strip');
    const cells = [
      ['已测', R.weak.length + R.shaky.length + R.mastered.length, ''],
      ['掌握', R.mastered.length, 'mastered'],
      ['不稳', R.shaky.length, 'shaky'],
      ['薄弱', R.weak.length, 'weak'],
    ];
    for (const [lab, n, cls] of cells) {
      const c = el('div', 'rs ' + cls);
      c.appendChild(el('div', 'n', String(n)));
      c.appendChild(el('div', 'l', lab));
      strip.appendChild(c);
    }
    wrap.appendChild(strip);

    // root causes
    const cRoot = el('div', 'res-card');
    const hR = el('h3', '', '根因：最该先补的地方');
    cRoot.appendChild(hR);
    cRoot.appendChild(el('div', 'why',
      R.weak.length
        ? '这些知识点被判定为薄弱，而且沿着先修关系再往下查，没有再发现更早的薄弱项——问题大概率从这里开始。'
        : (R.shaky.length ? '没有发现明显薄弱的知识点；有几项不稳，概念可能还不够牢。' : '恭喜，这次测到的知识点都掌握住了。')));
    if (R.roots.length) {
      const list = el('div', 'res-list');
      for (const id of R.roots) list.appendChild(resTopicRow(id));
      cRoot.appendChild(list);
    } else if (R.shaky.length) {
      const list = el('div', 'res-list');
      for (const id of R.shaky) list.appendChild(resTopicRow(id));
      cRoot.appendChild(list);
    } else {
      cRoot.appendChild(el('div', 'muted', R.mastered.length ? '全部掌握。' : '还没有测到任何知识点。'));
    }
    wrap.appendChild(cRoot);

    // shaky
    if (R.shaky.length) {
      const cShaky = el('div', 'res-card');
      cShaky.appendChild(el('h3', '', '不稳：概念可能不够牢'));
      cShaky.appendChild(el('div', 'why', '第一题答对、第二题答错，说明会一些但还不稳定。'));
      const list = el('div', 'res-list');
      for (const id of R.shaky) list.appendChild(resTopicRow(id));
      cShaky.appendChild(list);
      wrap.appendChild(cShaky);
    }

    // learning path
    if (R.order.length) {
      const cPath = el('div', 'res-card');
      cPath.appendChild(el('h3', '', '学习路径：先补什么，后补什么'));
      cPath.appendChild(el('div', 'why', '按先修关系排序：前面的学会了，后面的才学得动。'));
      const ol = el('ol', 'path-list');
      for (const id of R.order) {
        const t = core.byId.get(id);
        const li = el('li');
        li.appendChild(el('span', 'stepno', String(ol.children.length + 1)));
        const body = el('div');
        const nb = el('button', 'pname', t.name);
        nb.type = 'button';
        nb.addEventListener('click', () => { location.hash = `#/explore?subject=${sess.subject}&topic=${encodeURIComponent(id)}`; });
        body.appendChild(nb);
        const sup = R.supports.get(id) || [];
        const why = el('span', 'pwhy', `${bookName(sess.subject, t.grade)} · ${t.chapter || ''}` + (sup.length ? ` — 学会它，后面的「${sup.map((x) => core.byId.get(x).name).join('」「')}」才有基础` : ''));
        body.appendChild(why);
        li.appendChild(body);
        ol.appendChild(li);
      }
      cPath.appendChild(ol);
      wrap.appendChild(cPath);
    }

    // mastered
    if (R.mastered.length) {
      const det = document.createElement('details');
      det.className = 'res-more';
      det.open = false;
      const sum = document.createElement('summary');
      sum.textContent = `已掌握（${R.mastered.length} 个知识点）`;
      det.appendChild(sum);
      const list = el('div', 'res-list');
      for (const id of R.mastered) list.appendChild(resTopicRow(id));
      det.appendChild(list);
      wrap.appendChild(det);
    }

    if (sess.queue && sess.queue.length) {
      wrap.appendChild(el('p', 'small muted', `还有 ${sess.queue.length} 个排队中的知识点没有测。`));
    }

    // actions
    const actions = el('div', 'res-actions');
    const again = el('button', 'btn primary', '重新诊断同一范围');
    again.type = 'button';
    again.addEventListener('click', () => startNew(sess.subject, sess.targets.slice(), sess.scopeLabel));
    actions.appendChild(again);

    const exp = el('button', 'btn', '导出结果 JSON');
    exp.type = 'button';
    exp.addEventListener('click', exportJSON);
    actions.appendChild(exp);

    const pr = el('button', 'btn', '打印 / 存为 PDF');
    pr.type = 'button';
    pr.addEventListener('click', () => window.print());
    actions.appendChild(pr);

    const back = el('a', 'btn ghost', '换一个范围');
    back.href = `#/diagnose?subject=${sess.subject}`;
    actions.appendChild(back);
    wrap.appendChild(actions);

    view.appendChild(wrap);
  }

  function exportJSON() {
    const R = computeResults(sess);
    const out = {
      generatedAt: new Date().toISOString(),
      subject: sess.subject,
      subjectName: subjectName(sess.subject),
      scope: sess.scopeLabel,
      startedAt: new Date(sess.startedAt).toISOString(),
      finished: !!sess.finished,
      counts: { weak: R.weak.length, shaky: R.shaky.length, mastered: R.mastered.length },
      rootCauses: R.roots.map((id) => ({ id, name: core.byId.get(id).name, chapter: core.byId.get(id).chapter })),
      weak: R.weak.map((id) => ({ id, name: core.byId.get(id).name })),
      shaky: R.shaky.map((id) => ({ id, name: core.byId.get(id).name })),
      mastered: R.mastered.map((id) => ({ id, name: core.byId.get(id).name })),
      learningPath: R.order.map((id) => ({ id, name: core.byId.get(id).name })),
      answered: (sess.log || []).length,
      log: sess.log,
    };
    const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `diagnose-${sess.subject}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  // ---------- entry ----------
  try { await ensureQuestions(subject); } catch (e) { console.warn('questions load failed', e); }

  const targetParam = params.get('target');
  if (targetParam) {
    // resolve aliases (may expand to several targets)
    let targets = [targetParam];
    const alias = resolveAlias(targetParam);
    if (alias && alias.length) targets = alias.slice();
    targets = targets.filter((id) => core.byId.has(id));
    if (targets.length) {
      const a = core.byId.get(targetParam) || core.byId.get(targets[0]);
      const label = targets.length > 1 ? `「${a.name}」（${targets.length} 个关联知识点）` : `「${a.name}」`;
      startNew(subject, targets, label);
      return;
    }
  }
  renderStart();
}
