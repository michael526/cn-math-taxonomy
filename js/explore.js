// explore.js — the knowledge graph page: TOC list, local graph, topic detail.

import {
  SUBJECTS, SUBJECT_MAP, subjectName, core, stageOf, STAGE_NAMES, bookName,
  getPreferredSubject, setPreferredSubject, chapterGroup, TYPE_NAMES,
  loadQuestions, loadStandards, resolveAlias, subjectFromId, el, setFigure,
} from './store.js';
import { computeLocalGraph, layoutGraph, renderGraph } from './graph.js';

const DEPTHS = [['1', '1 层'], ['2', '2 层'], ['3', '3 层'], ['all', '全部']];

export async function renderExplore(view, params) {
  let subject = params.get('subject');
  if (!SUBJECT_MAP.has(subject)) subject = getPreferredSubject();
  else setPreferredSubject(subject);

  let topicParam = params.get('topic') || null;
  if (topicParam) {
    const targets = resolveAlias(topicParam);
    if (targets && targets.length) topicParam = targets[0];
    if (!targets && !core.byId.has(topicParam)) topicParam = null;
    if (targets && core.byId.has(topicParam)) subject = subjectFromId(topicParam);
  }

  const state = {
    subject,
    stage: params.get('stage') || '',
    grade: params.get('grade') != null && params.get('grade') !== '' ? Number(params.get('grade')) : null,
    domain: params.get('domain') || '',
    q: params.get('q') || '',
    topic: topicParam,
    depth: params.get('depth') || '2',
    expandedAll: null,
  };
  if (!DEPTHS.some(([d]) => d === state.depth)) state.depth = '2';

  function hashFor() {
    const p = new URLSearchParams();
    p.set('subject', state.subject);
    if (state.stage !== '') p.set('stage', state.stage);
    if (state.grade != null) p.set('grade', String(state.grade));
    if (state.domain) p.set('domain', state.domain);
    if (state.q) p.set('q', state.q);
    if (state.topic) p.set('topic', state.topic);
    if (state.depth !== '2') p.set('depth', state.depth);
    return '#/explore?' + p.toString();
  }
  function syncHash() {
    history.replaceState(null, '', hashFor());
  }

  const topicsAll = core.bySubject.get(state.subject) || [];
  const grades = [...new Set(topicsAll.map((t) => t.grade))].sort((a, b) => a - b);
  const domains = [...new Set(topicsAll.map((t) => t.domain))].filter(Boolean);
  const stagesPresent = [...new Set(topicsAll.map((t) => stageOf(t.grade)))].sort();
  if (state.grade != null && (!Number.isFinite(state.grade) || !grades.includes(state.grade))) state.grade = null;
  if (state.stage !== '' && !stagesPresent.includes(Number(state.stage))) state.stage = '';
  if (state.domain && !domains.includes(state.domain)) state.domain = '';

  // ---------- toolbar ----------
  const bar = el('div', 'explore-bar');

  const search = el('input', 'search');
  search.type = 'search';
  search.placeholder = `搜索「${subjectName(state.subject)}」知识点…`;
  search.setAttribute('aria-label', '搜索知识点');
  search.value = state.q;
  bar.appendChild(search);

  const seg = el('div', 'seg');
  seg.setAttribute('role', 'group');
  seg.setAttribute('aria-label', '学段筛选');
  const stageBtns = [['', '全部']].concat(stagesPresent.map((s) => [String(s), STAGE_NAMES[s]]));
  const stageBtnByVal = new Map();
  for (const [val, label] of stageBtns) {
    const b = el('button', '', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', state.stage === val ? 'true' : 'false');
    b.addEventListener('click', () => {
      state.stage = val;
      if (state.grade != null && val !== '' && stageOf(state.grade) !== Number(val)) state.grade = null;
      for (const [v, btn] of stageBtnByVal) btn.setAttribute('aria-pressed', v === state.stage ? 'true' : 'false');
      rebuildGradeOptions();
      syncHash();
      renderList();
    });
    stageBtnByVal.set(val, b);
    seg.appendChild(b);
  }
  if (stagesPresent.length > 1) bar.appendChild(seg);

  const gradeSel = el('select');
  gradeSel.setAttribute('aria-label', '年级筛选');
  bar.appendChild(gradeSel);
  function rebuildGradeOptions() {
    gradeSel.innerHTML = '';
    const opt0 = el('option', '', '全部年级');
    opt0.value = '';
    gradeSel.appendChild(opt0);
    const list = grades.filter((g) => state.stage === '' || stageOf(g) === Number(state.stage));
    for (const g of list) {
      const o = el('option', '', bookName(state.subject, g));
      o.value = String(g);
      gradeSel.appendChild(o);
    }
    gradeSel.value = state.grade != null ? String(state.grade) : '';
  }
  rebuildGradeOptions();
  gradeSel.addEventListener('change', () => {
    state.grade = gradeSel.value === '' ? null : Number(gradeSel.value);
    syncHash();
    renderList();
  });

  const domainSel = el('select');
  domainSel.setAttribute('aria-label', '领域筛选');
  const optD0 = el('option', '', '全部领域');
  optD0.value = '';
  domainSel.appendChild(optD0);
  for (const d of domains) {
    const o = el('option', '', d);
    o.value = d;
    domainSel.appendChild(o);
  }
  domainSel.value = state.domain || '';
  bar.appendChild(domainSel);
  domainSel.addEventListener('change', () => {
    state.domain = domainSel.value;
    syncHash();
    renderList();
  });

  search.addEventListener('input', () => {
    state.q = search.value.trim();
    syncHash();
    renderList();
  });

  view.appendChild(bar);

  // ---------- grid ----------
  const grid = el('div', 'explore-grid');
  view.appendChild(grid);

  const toc = el('aside', 'panel explore-toc');
  const tocCount = el('div', 'toc-count');
  const tocScroll = el('div', 'toc-scroll');
  toc.appendChild(tocCount);
  toc.appendChild(tocScroll);
  grid.appendChild(toc);

  const main = el('div', 'explore-main');
  grid.appendChild(main);

  const graphPanel = el('section', 'panel graph-panel');
  const ghead = el('div', 'graph-head');
  const gtitle = el('div', 'gtitle', '局部图');
  ghead.appendChild(gtitle);
  const dseg = el('div', 'seg');
  dseg.setAttribute('role', 'group');
  dseg.setAttribute('aria-label', '向上展开层数');
  dseg.title = '向上展开的先修层数';
  const depthBtns = new Map();
  for (const [val, label] of DEPTHS) {
    const b = el('button', '', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', state.depth === val ? 'true' : 'false');
    b.addEventListener('click', () => {
      state.depth = val;
      for (const [v, btn] of depthBtns) btn.setAttribute('aria-pressed', v === val ? 'true' : 'false');
      syncHash();
      if (state.topic) renderGraphPanel(state.topic);
    });
    depthBtns.set(val, b);
    dseg.appendChild(b);
  }
  ghead.appendChild(dseg);
  graphPanel.appendChild(ghead);

  const graphWrap = el('div', 'graph-wrap');
  graphPanel.appendChild(graphWrap);

  const legend = el('div', 'graph-legend');
  legend.innerHTML = `
    <span class="lg"><span class="sw s0"></span>小学</span>
    <span class="lg"><span class="sw s1"></span>初中</span>
    <span class="lg"><span class="sw s2"></span>高中</span>
    <span class="lg"><span class="ln"></span>必需先修</span>
    <span class="lg"><span class="ln soft"></span>有帮助</span>
    <span class="lg muted">拖动平移 · 双指缩放 · 点按节点切换</span>`;
  graphPanel.appendChild(legend);
  main.appendChild(graphPanel);

  const detail = el('aside', 'panel explore-detail detail');
  grid.appendChild(detail);

  // ---------- list rendering ----------
  function filteredTopics() {
    const q = state.q.toLowerCase();
    return topicsAll.filter((t) => {
      if (state.stage !== '' && stageOf(t.grade) !== Number(state.stage)) return false;
      if (state.grade != null && t.grade !== state.grade) return false;
      if (state.domain && t.domain !== state.domain) return false;
      if (q) {
        const hay = `${t.name} ${t.description || ''} ${t.chapter || ''} ${t.domain || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderList() {
    const list = filteredTopics();
    tocCount.textContent = state.q
      ? `搜索「${state.q}」：${list.length} 个知识点`
      : `${list.length} 个知识点` + (state.grade != null ? ` · ${bookName(state.subject, state.grade)}` : '');

    const frag = document.createDocumentFragment();
    // group by (grade, chapterGroup), preserving data order
    const groups = new Map();
    for (const t of list) {
      const key = t.grade + '|' + chapterGroup(t.chapter);
      if (!groups.has(key)) groups.set(key, { title: chapterGroup(t.chapter), stage: stageOf(t.grade), items: [] });
      groups.get(key).items.push(t);
    }
    if (!list.length) {
      const e = el('div', 'empty', '没有符合条件的知识点');
      e.style.margin = '10px';
      frag.appendChild(e);
    }
    for (const g of groups.values()) {
      const d = document.createElement('details');
      d.className = 'toc-group';
      d.open = true;
      const s = document.createElement('summary');
      s.textContent = g.title;
      d.appendChild(s);
      for (const t of g.items) {
        const b = el('button', 'toc-item');
        b.type = 'button';
        if (t.id === state.topic) b.setAttribute('aria-current', 'true');
        const nm = el('span', '', t.name);
        b.appendChild(nm);
        const dot = el('span', 'tstage');
        dot.style.background = g.stage === 0 ? 'var(--s1)' : g.stage === 1 ? 'var(--s2)' : 'var(--s3)';
        dot.title = STAGE_NAMES[g.stage];
        b.appendChild(dot);
        b.addEventListener('click', () => selectTopic(t.id));
        d.appendChild(b);
      }
      frag.appendChild(d);
    }
    tocScroll.innerHTML = '';
    tocScroll.appendChild(frag);

    // bring the selected item into the scroll view if present
    const sel = tocScroll.querySelector('.toc-item[aria-current="true"]');
    if (sel) {
      const top = sel.offsetTop;
      const h = tocScroll.clientHeight;
      if (top < tocScroll.scrollTop + 40 || top > tocScroll.scrollTop + h - 60) {
        tocScroll.scrollTop = Math.max(0, top - h / 2);
      }
    }
  }

  // ---------- graph panel ----------
  function renderGraphPanel(id) {
    const t = core.byId.get(id);
    if (!t) return;
    gtitle.textContent = `「${t.name}」的先修关系`;
    graphWrap.innerHTML = '';
    const depthUp = state.depth === 'all' ? 'all' : Number(state.depth);
    const maxNodes = state.expandedAll === id ? Infinity : 80;
    const res = computeLocalGraph(id, depthUp, { maxNodes });
    if (res.tooMany) {
      const guard = el('div', 'graph-guard');
      guard.appendChild(el('p', '', `「${t.name}」在全部祖先模式下共有 ${res.ancestorCount} 个先修知识点，一次画出来会难以辨认。`));
      const row = el('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:10px';
      const bAll = el('button', 'btn small', `仍然展开全部（${res.ancestorCount}）`);
      bAll.type = 'button';
      bAll.addEventListener('click', () => {
        state.expandedAll = id;
        renderGraphPanel(id);
      });
      const b2 = el('button', 'btn small', '只看 2 层');
      b2.type = 'button';
      b2.addEventListener('click', () => {
        state.depth = '2';
        for (const [v, btn] of depthBtns) btn.setAttribute('aria-pressed', v === '2' ? 'true' : 'false');
        syncHash();
        renderGraphPanel(id);
      });
      row.appendChild(bAll);
      row.appendChild(b2);
      guard.appendChild(row);
      graphWrap.appendChild(guard);
      return;
    }
    const g = layoutGraph(res);
    renderGraph(graphWrap, g, { onSelect: selectTopic });
  }

  // ---------- detail panel ----------
  let detailToken = 0;

  function relButton(rel, kind) {
    const other = core.byId.get(rel.id);
    if (!other) return null;
    const b = el('button', 'rel');
    b.type = 'button';
    const top = el('span', 'rel-top');
    top.appendChild(el('span', '', other.name));
    const st = stageOf(other.grade);
    top.appendChild(el('span', 'tag s' + st, STAGE_NAMES[st] + '·' + bookName(state.subject, other.grade)));
    top.appendChild(el('span', 'tag ' + (rel.strength === 'soft' ? 'soft' : 'hard'), rel.strength === 'soft' ? '有帮助' : '必需先修'));
    b.appendChild(top);
    if (rel.reason) b.appendChild(el('span', 'rel-reason', rel.reason));
    b.addEventListener('click', () => selectTopic(rel.id));
    return b;
  }

  function sampleQuestionBlock(q) {
    const box = el('div', 'sample-q');
    box.appendChild(el('div', 'sq-prompt', q.prompt || ''));
    if (q.figure) {
      const f = el('div', 'qfigure');
      setFigure(f, q.figure, 340, 180);
      box.appendChild(f);
    }
    if (q.type === 'choice' && q.choices) {
      const ul = el('ul', 'sq-choices');
      for (const c of q.choices) {
        const li = el('li', '', `${c.key}. ${c.text || ''}`);
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }
    const det = document.createElement('details');
    const sum = document.createElement('summary');
    sum.textContent = '显示答案与解析';
    det.appendChild(sum);
    const ans = el('div', 'fb-ans');
    ans.style.marginTop = '6px';
    let ansText = String(q.answer || '');
    if (q.type === 'choice') {
      const c = (q.choices || []).find((x) => x.key === q.answer);
      if (c) ansText = `${c.key}. ${c.text}`;
    }
    ans.appendChild(el('div', '', `答案：${ansText}`));
    if (q.explanation) ans.appendChild(el('div', 'muted', `解析：${q.explanation}`));
    det.appendChild(ans);
    box.appendChild(det);
    return box;
  }

  async function renderDetail(id) {
    const token = ++detailToken;
    const t = core.byId.get(id);
    detail.innerHTML = '<div class="loading">载入词条…</div>';
    let questions = null; let standards = null;
    try {
      const [qData, stdMap] = await Promise.all([
        loadQuestions(state.subject).catch(() => null),
        loadStandards().catch(() => null),
      ]);
      questions = qData; standards = stdMap;
    } catch { /* ignore */ }
    if (token !== detailToken) return;
    detail.innerHTML = '';
    const tNow = core.byId.get(state.topic);
    if (!tNow) return;
    const tt = tNow;

    const crumb = el('div', 'detail-crumb');
    const st = stageOf(tt.grade);
    crumb.appendChild(el('span', 'tag s' + st, STAGE_NAMES[st]));
    crumb.appendChild(el('span', 'tag', tt.domain || '未分领域'));
    crumb.appendChild(el('span', 'tag', TYPE_NAMES[tt.type] || tt.type || ''));
    detail.appendChild(crumb);

    detail.appendChild(el('h2', '', tt.name));
    const meta = el('div', 'detail-meta',
      `${bookName(state.subject, tt.grade)}${tt.semester && tt.semester !== '上' && state.subject !== 'coding' && tt.grade <= 9 ? ' · ' + (tt.semester === '全' ? '全一册' : tt.semester + '册') : ''} · ${tt.chapter || ''}`);
    detail.appendChild(meta);

    if (tt.description) {
      const sec = el('div', 'detail-sec');
      sec.appendChild(el('h3', '', '说明'));
      sec.appendChild(el('p', '', tt.description));
      detail.appendChild(sec);
    }

    if (tt.mastery_criteria && tt.mastery_criteria.length) {
      const sec = el('div', 'detail-sec');
      sec.appendChild(el('h3', '', '掌握标准'));
      const ul = el('ul');
      for (const c of tt.mastery_criteria) ul.appendChild(el('li', '', c));
      sec.appendChild(ul);
      detail.appendChild(sec);
    }

    // prerequisites
    const pre = core.prereqs.get(id) || [];
    const secPre = el('div', 'detail-sec');
    secPre.appendChild(el('h3', '', `先修（${pre.length}）`));
    if (!pre.length) {
      secPre.appendChild(el('p', 'muted', '没有先修知识点——这里是这条知识链的起点。' + (tt.root_reason ? ' ' + tt.root_reason : '')));
    } else {
      const box = el('div', 'rel-list');
      for (const r of pre) { const b = relButton(r, 'pre'); if (b) box.appendChild(b); }
      secPre.appendChild(box);
    }
    detail.appendChild(secPre);

    // dependents
    const dep = core.dependents.get(id) || [];
    if (dep.length) {
      const secDep = el('div', 'detail-sec');
      secDep.appendChild(el('h3', '', `被这些知识点依赖（${dep.length}）`));
      const box = el('div', 'rel-list');
      for (const r of dep) { const b = relButton(r, 'dep'); if (b) box.appendChild(b); }
      secDep.appendChild(box);
      detail.appendChild(secDep);
    }

    // standards
    if (tt.standards && tt.standards.length) {
      const sec = el('div', 'detail-sec');
      sec.appendChild(el('h3', '', '课程标准'));
      for (const s of tt.standards) {
        const item = standards && standards.get(s.id);
        const d = el('div', 'std-item');
        const idLine = el('span', 'std-id', `${s.id}${s.confidence ? ' · ' + s.confidence : ''}${item && item.page_or_ref ? ' · ' + item.page_or_ref : ''}`);
        d.appendChild(idLine);
        if (item) d.appendChild(document.createTextNode(item.text));
        else d.appendChild(document.createTextNode('（未找到条文）'));
        sec.appendChild(d);
      }
      detail.appendChild(sec);
    }

    // sample question
    if (questions) {
      const qs = questions.byTopic.get(id) || [];
      if (qs.length) {
        const sec = el('div', 'detail-sec');
        sec.appendChild(el('h3', '', `样题（共 ${qs.length} 题）`));
        sec.appendChild(sampleQuestionBlock(qs[0]));
        detail.appendChild(sec);
      }
    }

    // related math / cross-subject links
    if (tt.mathLinks && tt.mathLinks.length) {
      const sec = el('div', 'detail-sec');
      sec.appendChild(el('h3', '', '相关数学知识点'));
      const box = el('div', 'rel-list');
      for (const l of tt.mathLinks) {
        const mt = core.byId.get(l.id);
        if (!mt) continue;
        const b = el('button', 'rel');
        b.type = 'button';
        const top = el('span', 'rel-top');
        top.appendChild(el('span', '', mt.name));
        b.appendChild(top);
        if (l.reason) b.appendChild(el('span', 'rel-reason', l.reason));
        b.addEventListener('click', () => { location.hash = `#/explore?subject=math&topic=${encodeURIComponent(l.id)}`; });
        box.appendChild(b);
      }
      sec.appendChild(box);
      detail.appendChild(sec);
    }
    const xl = core.crossLinks.get(id) || [];
    if (xl.length) {
      const sec = el('div', 'detail-sec');
      sec.appendChild(el('h3', '', '跨学科关联'));
      const box = el('div', 'rel-list');
      for (const l of xl) {
        const b = el('button', 'rel');
        b.type = 'button';
        b.appendChild(el('span', 'rel-top', `${l.subjectName} · ${l.name}`));
        b.addEventListener('click', () => { location.hash = `#/explore?subject=${subjectFromId(l.id)}&topic=${encodeURIComponent(l.id)}`; });
        box.appendChild(b);
      }
      sec.appendChild(box);
      detail.appendChild(sec);
    }

    // actions
    const actions = el('div', 'detail-actions');
    const a1 = el('a', 'btn primary', '诊断这个知识点');
    a1.href = `#/diagnose?subject=${state.subject}&target=${encodeURIComponent(id)}`;
    const a2 = el('a', 'btn', '练习本知识点');
    a2.href = `#/practice?subject=${state.subject}&topic=${encodeURIComponent(id)}`;
    actions.appendChild(a1);
    actions.appendChild(a2);
    detail.appendChild(actions);
  }

  function selectTopic(id) {
    if (id == null) return;
    const targets = resolveAlias(id);
    if (targets && targets.length) id = targets[0];
    if (!core.byId.has(id)) return;
    if (state.depth === 'all' && state.expandedAll !== id) state.expandedAll = null;
    state.topic = id;
    syncHash();
    renderList();
    renderGraphPanel(id);
    renderDetail(id);
  }

  // ---------- initial paint ----------
  renderList();
  if (state.topic && core.byId.has(state.topic)) {
    renderGraphPanel(state.topic);
    renderDetail(state.topic);
  } else {
    detail.innerHTML = '';
    const ph = el('div', 'detail');
    ph.style.padding = '6px 2px';
    ph.appendChild(el('h2', '', '选一个知识点'));
    ph.appendChild(el('p', 'muted', '从左侧目录或搜索框选一个知识点，这里会显示它的说明、课标条目、样题，以及它在先修关系里的位置。'));
    detail.appendChild(ph);
    const guard = el('div', 'graph-guard');
    guard.appendChild(el('p', '', '还没有选知识点，图谱会画在「当前知识点」周围。'));
    graphWrap.appendChild(guard);
  }
}
