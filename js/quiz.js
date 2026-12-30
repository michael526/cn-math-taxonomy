// quiz.js — answer normalisation, checking and the shared question card.

import { el, DIFF_NAMES, setFigure } from './store.js';

const FULLWIDTH = /[！-～]/g;

export function toHalfWidth(s) {
  return String(s == null ? '' : s)
    .replace(FULLWIDTH, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/　/g, ' ');
}

export function normText(s) {
  return toHalfWidth(s)
    .replace(/[−–—]/g, '-')
    .replace(/\s+/g, '')
    .replace(/[。．.、,，;；]+$/g, '')
    .toLowerCase();
}

export function parseNum(raw) {
  if (raw == null) return null;
  let s = toHalfWidth(raw).trim().replace(/[−–—]/g, '-').replace(/\s+/g, '');
  if (!s) return null;
  let pct = false;
  if (s.endsWith('%')) { pct = true; s = s.slice(0, -1); }
  if (s.includes('/')) {
    const parts = s.split('/');
    if (parts.length !== 2) return null;
    const a = Number(parts[0]); const b = Number(parts[1]);
    if (!isFinite(a) || !isFinite(b) || b === 0) return null;
    let v = a / b;
    if (pct) v /= 100;
    return v;
  }
  const n = Number(s);
  if (!isFinite(n)) return null;
  return pct ? n / 100 : n;
}

export function correctChoiceKey(q) {
  const keys = (q.choices || []).map((c) => c.key);
  if (keys.includes(q.answer)) return q.answer;
  const na = normText(q.answer);
  const hit = (q.choices || []).find((c) => normText(c.text) === na);
  return hit ? hit.key : q.answer;
}

export function expectedText(q) {
  if (q.type === 'choice') {
    const key = correctChoiceKey(q);
    const c = (q.choices || []).find((x) => x.key === key);
    return c ? `${c.key}. ${c.text || ''}`.trim() : String(q.answer);
  }
  return String(q.answer);
}

function numEq(a, b) {
  return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
}

// given: choice -> option key ; numeric/short -> raw string ;
// self -> '__self_right__' | '__self_wrong__'
export function checkAnswer(q, given) {
  if (q.type === 'self') {
    return { correct: given === '__self_right__' };
  }
  if (q.type === 'choice') {
    return { correct: String(given) === correctChoiceKey(q) };
  }
  if (q.type === 'numeric') {
    const raw = String(given == null ? '' : given);
    const accept = [q.answer, ...(q.accept || [])];
    if (accept.some((a) => normText(a) === normText(raw))) return { correct: true };
    const exp = String(q.answer).split(/[，,]/).map((s) => parseNum(s));
    let parts = raw.split(/[，,]/).map((s) => s.trim()).filter((s) => s.length > 0);
    if (exp.length > 1 && parts.length === 1) {
      const ws = parts[0].split(/\s+/).filter(Boolean);
      if (ws.length > 1) parts = ws;
    }
    const got = parts.map((s) => parseNum(s));
    if (got.length !== exp.length || got.some((v) => v == null) || exp.some((v) => v == null)) return { correct: false };
    if (q.unordered) {
      const A = [...exp].sort((a, b) => a - b);
      const B = [...got].sort((a, b) => a - b);
      return { correct: A.every((v, i) => numEq(v, B[i])) };
    }
    return { correct: exp.every((v, i) => numEq(v, got[i])) };
  }
  // short
  const target = [q.answer, ...(q.accept || [])].map(normText);
  return { correct: target.includes(normText(given)) };
}

const TYPE_LABEL = { choice: '选择题', numeric: '填空题', short: '简答题', self: '开放题' };

// Build an interactive card. Returns { el }.
// opts.onSubmit(given) -> { correct, givenText }  (required)
// opts.onNext() called when the "next" button is pressed
// opts.nextLabel default '下一题'
export function buildQuestionCard(q, opts = {}) {
  const card = el('section', 'qcard');
  card.setAttribute('aria-live', 'off');

  const meta = el('div', 'qmeta');
  meta.appendChild(el('span', 'tag', TYPE_LABEL[q.type] || q.type));
  if (q.difficulty) meta.appendChild(el('span', 'tag', DIFF_NAMES[q.difficulty] || q.difficulty));
  card.appendChild(meta);

  const prompt = el('div', 'qprompt', q.prompt || '');
  card.appendChild(prompt);

  if (q.figure) {
    const fig = el('div', 'qfigure');
    setFigure(fig, q.figure, 560, 240);
    card.appendChild(fig);
  }

  const body = el('div', 'qbody');
  card.appendChild(body);

  const fbSlot = el('div');
  const nextSlot = el('div', 'qnext');
  let answered = false;

  function showFeedback(result) {
    answered = true;
    const ok = !!result.correct;
    const box = el('div', 'feedback ' + (ok ? 'correct' : 'wrong'));
    const title = el('div', 'fb-title', ok ? '回答正确' : '回答错误');
    box.appendChild(title);
    if (!ok) {
      if (result.givenText) box.appendChild(el('div', 'fb-ans', `你的答案：${result.givenText}`));
      box.appendChild(el('div', 'fb-ans', `正确答案：${expectedText(q)}`));
    }
    if (q.explanation) box.appendChild(el('div', 'fb-exp', `解析：${q.explanation}`));
    fbSlot.appendChild(box);
    if (opts.onNext) {
      const b = el('button', 'btn primary', opts.nextLabel || '下一题');
      b.type = 'button';
      b.addEventListener('click', () => opts.onNext());
      nextSlot.appendChild(b);
    }
  }

  function submit(given) {
    if (answered) return;
    const result = opts.onSubmit(given) || {};
    showFeedback(result);
  }

  if (q.type === 'choice') {
    const wrap = el('div', 'choices');
    wrap.setAttribute('role', 'group');
    const buttons = new Map();
    for (const c of q.choices || []) {
      const b = el('button', 'choice');
      b.type = 'button';
      const k = el('span', 'ck', c.key);
      b.appendChild(k);
      if (c.figure) {
        const cf = el('span', 'cfig');
        setFigure(cf, c.figure, 160, 90);
        b.appendChild(cf);
      }
      if (!q.hideChoiceText || !c.figure) {
        const t = el('span', 'ctext', c.text || '');
        b.appendChild(t);
      }
      b.setAttribute('aria-label', `${c.key}. ${c.text || ''}`);
      b.addEventListener('click', () => {
        if (answered) return;
        const res = opts.onSubmit(c.key) || {};
        // paint
        for (const [key, btn] of buttons) {
          btn.disabled = true;
          if (key === correctChoiceKey(q)) btn.classList.add('correct');
          else if (key === c.key) btn.classList.add('wrong');
        }
        showFeedback(res);
      });
      buttons.set(c.key, b);
      wrap.appendChild(b);
    }
    body.appendChild(wrap);
  } else if (q.type === 'numeric' || q.type === 'short') {
    const row = el('div', 'numin');
    const input = el('input');
    input.type = 'text';
    input.autocomplete = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    if (q.type === 'numeric') input.inputMode = 'text';
    input.placeholder = q.type === 'numeric'
      ? (q.max_items > 1 ? `共 ${q.max_items} 个答案，用逗号隔开` : '输入数值答案')
      : '输入你的答案';
    input.setAttribute('aria-label', '你的答案');
    const btn = el('button', 'btn primary', '提交');
    btn.type = 'button';
    function doSubmit() {
      if (answered) return;
      const v = input.value.trim();
      if (!v) { input.focus(); return; }
      const res = opts.onSubmit(v) || {};
      input.disabled = true;
      btn.disabled = true;
      showFeedback({ ...res, givenText: v });
    }
    btn.addEventListener('click', doSubmit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doSubmit(); } });
    row.appendChild(input);
    row.appendChild(btn);
    body.appendChild(row);
    setTimeout(() => { if (!opts.noFocus) input.focus(); }, 60);
  } else if (q.type === 'self') {
    const reveal = el('button', 'btn', '查看参考答案');
    reveal.type = 'button';
    const selfBtns = el('div', 'qnext');
    reveal.addEventListener('click', () => {
      reveal.hidden = true;
      const ref = el('div', 'feedback correct');
      ref.appendChild(el('div', 'fb-title', '参考答案'));
      ref.appendChild(el('div', 'fb-ans', String(q.answer || '')));
      if (q.explanation) ref.appendChild(el('div', 'fb-exp', `解析：${q.explanation}`));
      body.appendChild(ref);
      const yes = el('button', 'btn primary', '我答对了');
      yes.type = 'button';
      const no = el('button', 'btn', '我答错了');
      no.type = 'button';
      yes.addEventListener('click', () => {
        if (answered) return;
        yes.disabled = true; no.disabled = true;
        const res = opts.onSubmit('__self_right__') || {};
        showFeedback(res);
      });
      no.addEventListener('click', () => {
        if (answered) return;
        yes.disabled = true; no.disabled = true;
        const res = opts.onSubmit('__self_wrong__') || {};
        showFeedback(res);
      });
      selfBtns.appendChild(yes);
      selfBtns.appendChild(no);
      body.appendChild(selfBtns);
    });
    body.appendChild(reveal);
  } else {
    body.appendChild(el('div', 'muted', '不支持的题型：' + q.type));
  }

  card.appendChild(fbSlot);
  card.appendChild(nextSlot);

  return { el: card, isAnswered: () => answered };
}
