// practice.js — topic practice with feedback, and the mistake book.

import {
  SUBJECTS, SUBJECT_MAP, subjectName, core, stageOf, bookName,
  getPreferredSubject, setPreferredSubject, loadQuestions, el,
  lsGet, lsSet, fmtDate, toast, setFigure,
} from './store.js';
import { buildQuestionCard, checkAnswer, expectedText, correctChoiceKey } from './quiz.js';

const MISTAKE_KEY = 'kg.mistakes.v1';

function getMistakes() {
  const m = lsGet(MISTAKE_KEY, []);
  return Array.isArray(m) ? m : [];
}
function saveMistakes(m) { lsSet(MISTAKE_KEY, m); }

function recordMistake(subject, topicId, qId, userAnswer) {
  const m = getMistakes().filter((x) => x.qId !== qId);
  m.unshift({ qId, topicId, subject, userAnswer, ts: Date.now() });
  saveMistakes(m);
}
function removeMistake(qId) {
  const m = getMistakes();
  const next = m.filter((x) => x.qId !== qId);
  if (next.length !== m.length) saveMistakes(next);
}

function answerForDisplay(q, given) {
  if (q.type === 'choice') {
    const c = (q.choices || []).find((x) => x.key === given);
    return c ? `${c.key}. ${c.text}` : String(given);
  }
  if (q.type === 'self') return given === '__self_right__' ? '我答对了' : given === '__self_wrong__' ? '我答错了' : String(given);
  return String(given);
}

// ---------- practice ----------
export async function renderPractice(view, params) {
  let subject = params.get('subject');
  if (!SUBJECT_MAP.has(subject)) subject = getPreferredSubject();
  else setPreferredSubject(subject);
  const topicId = params.get('topic');
  const onlyQ = params.get('q');

  if (!topicId) { renderPicker(view, subject); return; }

  const topic = core.byId.get(topicId);
  if (!topic) {
    view.innerHTML = '';
    const box = el('div', 'empty', '找不到这个知识点。');
    view.appendChild(box);
    return;
  }

  let data;
  try {
    data = await loadQuestions(subject);
  } catch (e) {
    view.innerHTML = '';
    view.appendChild(el('div', 'empty', '题库载入失败：' + e.message));
    return;
  }
  let qs = (data.byTopic.get(topicId) || []).slice();
  if (onlyQ) qs = qs.filter((q) => q.id === onlyQ);
  if (!qs.length) {
    view.innerHTML = '';
    view.appendChild(el('div', 'empty', '这个知识点暂时没有题目。'));
    return;
  }

  const wrap = el('div', 'practice-wrap');
  view.innerHTML = '';
  view.appendChild(wrap);

  const state = { i: 0, correct: 0, done: false };

  function head(label) {
    const h = el('div', 'practice-head');
    const back = el('a', 'btn small ghost', '← 返回图谱');
    back.href = `#/explore?subject=${subject}&topic=${encodeURIComponent(topicId)}`;
    h.appendChild(back);
    h.appendChild(el('span', 'ptitle', `练习：${topic.name}`));
    h.appendChild(el('span', 'pmeta', label));
    return h;
  }

  function renderQuestion() {
    wrap.innerHTML = '';
    const q = qs[state.i];
    wrap.appendChild(head(`第 ${state.i + 1} / ${qs.length} 题`));
    const card = buildQuestionCard(q, {
      onSubmit: (given) => {
        const res = checkAnswer(q, given);
        if (res.correct) {
          state.correct += 1;
          removeMistake(q.id);
        } else {
          recordMistake(subject, topicId, q.id, given);
        }
        return { correct: !!res.correct, givenText: answerForDisplay(q, given) };
      },
      onNext: () => {
        state.i += 1;
        if (state.i >= qs.length) renderSummary();
        else renderQuestion();
      },
      nextLabel: state.i + 1 >= qs.length ? '查看结果' : '下一题',
    });
    wrap.appendChild(card.el);
  }

  function renderSummary() {
    wrap.innerHTML = '';
    wrap.appendChild(head('完成'));
    const box = el('div', 'qcard');
    const h = el('h2', 'serif');
    h.style.marginBottom = '8px';
    h.textContent = `答对 ${state.correct} / ${qs.length} 题`;
    box.appendChild(h);
    box.appendChild(el('p', 'muted', state.correct === qs.length
      ? '全部答对，这个知识点可以过了。'
      : '答错的题已经收进错题本，可以稍后重做。'));
    const row = el('div', 'qnext');
    if (onlyQ) {
      const b = el('a', 'btn primary', '返回错题本');
      b.href = '#/mistakes';
      row.appendChild(b);
    } else {
      const b1 = el('button', 'btn primary', '再练一遍');
      b1.type = 'button';
      b1.addEventListener('click', () => { state.i = 0; state.correct = 0; renderQuestion(); });
      row.appendChild(b1);
      const b2 = el('a', 'btn', '换一个知识点');
      b2.href = `#/practice?subject=${subject}`;
      row.appendChild(b2);
      const b3 = el('a', 'btn ghost', '查看错题本');
      b3.href = '#/mistakes';
      row.appendChild(b3);
    }
    box.appendChild(row);
    wrap.appendChild(box);
  }

  renderQuestion();
}

function renderPicker(view, subject) {
  view.innerHTML = '';
  const wrap = el('div', 'picker');
  const head = el('div', 'pagehead');
  head.appendChild(el('h1', '', '练习：选一个知识点'));
  head.appendChild(el('p', 'lede', '选一个知识点，把它的题库过一遍；答错的题会自动收进错题本。'));
  wrap.appendChild(head);

  const chips = el('div', 'chiprow');
  for (const s of SUBJECTS) {
    const c = el('button', 'chip');
    c.type = 'button';
    c.setAttribute('aria-pressed', s.code === subject ? 'true' : 'false');
    c.appendChild(el('span', 'glyph', s.glyph));
    c.appendChild(document.createTextNode(s.name));
    c.addEventListener('click', () => { location.hash = `#/practice?subject=${s.code}`; });
    chips.appendChild(c);
  }
  wrap.appendChild(chips);

  const search = el('div', 'diag-search');
  const input = el('input');
  input.type = 'search';
  input.placeholder = `搜索「${subjectName(subject)}」知识点…`;
  input.setAttribute('aria-label', '搜索知识点');
  search.appendChild(input);
  wrap.appendChild(search);

  const listBox = el('div', 'picker-list');
  wrap.appendChild(listBox);

  function renderList(q) {
    const qq = (q || '').trim().toLowerCase();
    const list = (core.bySubject.get(subject) || []).filter((t) =>
      !qq || `${t.name} ${t.chapter || ''} ${t.description || ''}`.toLowerCase().includes(qq)).slice(0, 80);
    listBox.innerHTML = '';
    if (!list.length) { listBox.appendChild(el('div', 'empty', '没有找到相关知识点')); return; }
    for (const t of list) {
      const b = el('button', 'rel');
      b.type = 'button';
      const top = el('span', 'rel-top');
      top.appendChild(el('span', '', t.name));
      const st = stageOf(t.grade);
      top.appendChild(el('span', 'tag s' + st, bookName(subject, t.grade)));
      top.appendChild(el('span', 'tag', t.domain || ''));
      b.appendChild(top);
      b.addEventListener('click', () => { location.hash = `#/practice?subject=${subject}&topic=${encodeURIComponent(t.id)}`; });
      listBox.appendChild(b);
    }
  }
  input.addEventListener('input', () => renderList(input.value));
  renderList('');
  view.appendChild(wrap);
}

// ---------- mistake book ----------
export async function renderMistakes(view, params) {
  view.innerHTML = '';
  const wrap = el('div', 'practice-wrap');
  const head = el('div', 'pagehead');
  head.appendChild(el('h1', '', '错题本'));
  head.appendChild(el('p', 'lede', '做练习时答错的题会自动收进这里；在练习中答对同一题后会自动移除。'));
  wrap.appendChild(head);

  let mistakes = getMistakes();
  if (!mistakes.length) {
    const box = el('div', 'empty');
    box.appendChild(el('p', '', '错题本还是空的。去做几道题，答错的题会出现在这里。'));
    const a = el('a', 'btn primary', '去练习');
    a.href = '#/practice';
    box.appendChild(a);
    wrap.appendChild(box);
    view.appendChild(wrap);
    return;
  }

  // group by subject
  const bySubj = new Map();
  for (const m of mistakes) {
    if (!bySubj.has(m.subject)) bySubj.set(m.subject, []);
    bySubj.get(m.subject).push(m);
  }

  // load questions for each subject (lazy, tolerate errors)
  const qMaps = new Map();
  for (const s of bySubj.keys()) {
    try {
      const data = await loadQuestions(s);
      qMaps.set(s, new Map(data.list.map((q) => [q.id, q])));
    } catch { qMaps.set(s, new Map()); }
  }

  const toolbar = el('div', 'practice-head');
  toolbar.appendChild(el('span', 'pmeta', `共 ${mistakes.length} 题`));
  const clear = el('button', 'btn small danger', '清空全部');
  clear.type = 'button';
  clear.addEventListener('click', () => {
    if (window.confirm('确定清空错题本吗？')) {
      saveMistakes([]);
      toast('错题本已清空');
      renderMistakes(view, params);
    }
  });
  toolbar.appendChild(clear);
  wrap.appendChild(toolbar);
  wrap.appendChild(el('div', 'rule'));

  for (const [s, list] of bySubj) {
    const sh = el('div', 'section-head');
    sh.appendChild(el('h2', '', subjectName(s)));
    sh.appendChild(el('span', 'sub', `${list.length} 题`));
    wrap.appendChild(sh);

    for (const m of list) {
      const q = qMaps.get(s).get(m.qId);
      const topic = core.byId.get(m.topicId);
      const item = el('article', 'mistake-item');
      const mh = el('div', 'mi-head');
      mh.appendChild(el('span', '', topic ? `知识点：${topic.name}` : m.topicId));
      if (topic) mh.appendChild(el('span', 'tag s' + stageOf(topic.grade), bookName(s, topic.grade)));
      mh.appendChild(el('span', 'muted', fmtDate(m.ts)));
      item.appendChild(mh);

      if (q) {
        item.appendChild(el('div', 'mi-prompt', q.prompt || ''));
        if (q.figure) {
          const f = el('div', 'qfigure');
          setFigure(f, q.figure, 400, 200);
          item.appendChild(f);
        }
        if (q.type === 'choice' && q.choices) {
          const ul = el('ul', 'sq-choices');
          ul.style.cssText = 'margin:6px 0 0;padding:0;list-style:none;color:var(--ink-2);font-size:13.5px';
          for (const c of q.choices) ul.appendChild(el('li', '', `${c.key}. ${c.text || ''}`));
          item.appendChild(ul);
        }
        const body = el('div', 'mi-body');
        body.appendChild(el('div', '', `你的答案：${answerForDisplay(q, m.userAnswer)}`));
        body.appendChild(el('div', '', `正确答案：${expectedText(q)}`));
        if (q.explanation) body.appendChild(el('div', 'muted', `解析：${q.explanation}`));
        item.appendChild(body);
      } else {
        item.appendChild(el('div', 'mi-prompt', '（题目数据缺失）'));
      }

      const acts = el('div', 'mi-actions');
      if (topic) {
        const redo = el('a', 'btn small primary', '重做这道题');
        redo.href = `#/practice?subject=${s}&topic=${encodeURIComponent(m.topicId)}&q=${encodeURIComponent(m.qId)}`;
        acts.appendChild(redo);
        const open = el('a', 'btn small', '查看知识点');
        open.href = `#/explore?subject=${s}&topic=${encodeURIComponent(m.topicId)}`;
        acts.appendChild(open);
      }
      const rm = el('button', 'btn small danger', '移除');
      rm.type = 'button';
      rm.addEventListener('click', () => {
        removeMistake(m.qId);
        renderMistakes(view, params);
      });
      acts.appendChild(rm);
      item.appendChild(acts);
      wrap.appendChild(item);
    }
    wrap.appendChild(el('hr', 'rule'));
  }

  view.appendChild(wrap);
}
