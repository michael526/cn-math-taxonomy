// store.js — data loading, indexes, labels and shared helpers.

export const SUBJECTS = [
  { code: 'math', name: '数学', glyph: '数' },
  { code: 'chinese', name: '语文', glyph: '语' },
  { code: 'english', name: '英语', glyph: '英' },
  { code: 'physics', name: '物理', glyph: '物' },
  { code: 'chemistry', name: '化学', glyph: '化' },
  { code: 'biology', name: '生物', glyph: '生' },
  { code: 'history', name: '历史', glyph: '史' },
  { code: 'geography', name: '地理', glyph: '地' },
  { code: 'morality', name: '道德与法治', glyph: '道' },
  { code: 'science', name: '科学', glyph: '科' },
  { code: 'politics', name: '思想政治', glyph: '政' },
  { code: 'ai_literacy', name: '人工智能素养', glyph: '智' },
  { code: 'coding', name: '编程', glyph: '编' },
];
export const SUBJECT_MAP = new Map(SUBJECTS.map((s) => [s.code, s]));

export function subjectName(code) {
  return (SUBJECT_MAP.get(code) || { name: code }).name;
}

const CN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
export function cnNum(n) {
  if (n <= 10) return n === 10 ? '十' : CN[n];
  if (n < 20) return '十' + CN[n - 10];
  return String(n);
}

// High-school book labels per subject (grades 10+). Mirrors the dataset README.
const HIGH_LABELS = {
  math: { 10: '高一', 11: '高二', 12: '选必一', 13: '选必二', 14: '选必三' },
  english: { 10: '必修一', 11: '必修二', 12: '必修三', 13: '选必一', 14: '选必二', 15: '选必三', 16: '选必四' },
  chinese: { 10: '必修上', 11: '必修下', 12: '选必上', 13: '选必中', 14: '选必下' },
  physics: { 10: '必修一', 11: '必修二', 12: '必修三', 13: '选必一', 14: '选必二', 15: '选必三' },
  chemistry: { 10: '必修一', 11: '必修二', 12: '选必一', 13: '选必二', 14: '选必三' },
  history: { 10: '必修一', 11: '必修二', 12: '选必一', 13: '选必二', 14: '选必三' },
  geography: { 10: '必修一', 11: '必修二', 12: '选必一', 13: '选必二', 14: '选必三' },
  biology: { 10: '必修一', 11: '必修二', 12: '选必一', 13: '选必二', 14: '选必三' },
  politics: { 10: '必修一', 11: '必修二', 12: '必修三', 13: '必修四', 14: '选必一', 15: '选必二', 16: '选必三' },
  ai_literacy: { 1: '小学', 7: '初中', 10: '高中' },
};

export const STAGE_NAMES = ['小学', '初中', '高中'];
export function stageOf(grade) {
  if (grade <= 6) return 0;
  if (grade <= 9) return 1;
  return 2;
}

export function bookName(subject, grade) {
  if (grade == null) return '全部';
  if (subject === 'coding') return grade <= 9 ? `${cnNum(grade)}年级` : '编程闯关';
  if (subject === 'ai_literacy') return HIGH_LABELS.ai_literacy[grade] || `${grade}年级`;
  if (grade <= 9) return `${cnNum(grade)}年级`;
  return (HIGH_LABELS[subject] && HIGH_LABELS[subject][grade]) || `${grade}年级`;
}

// For a grade, the semester books ("上册"/"下册"/"全一册") actually present in data.
export function semesterLabel(subject, grade, sem) {
  if (subject === 'ai_literacy' || subject === 'coding' || sem === '全') return '';
  return sem === '上' ? '上册' : sem === '下' ? '下册' : '';
}

export const TYPE_NAMES = {
  conceptual: '概念', procedural: '方法', reasoning: '推理', application: '应用', modeling: '建模',
};
export const DIFF_NAMES = { basic: '基础', standard: '标准', advanced: '进阶', challenge: '挑战' };

const SEM_ORDER = { 上: 0, 下: 1, 全: 2 };

// ---------- chapter grouping (for the table-of-contents list) ----------
export function chapterGroup(chapter) {
  const toks = String(chapter || '').split(/\s+/).filter(Boolean);
  const i = toks.findIndex((t) => /第.+?(章|单元)/.test(t));
  if (i >= 0) {
    const next = toks[i + 1];
    const hasTitle = next && !/^第\d+(课|节)?$/.test(next) && !/^\d+(\.\d+)+$/.test(next) && !/^第.+?(章|单元)$/.test(next);
    return toks.slice(0, i + (hasTitle ? 2 : 1)).join(' ');
  }
  return toks.join(' ') || '未分章';
}

// ---------- core data ----------
export const core = {
  loaded: false,
  topics: [],
  byId: new Map(),
  prereqs: new Map(),     // topicId -> [{ id (prerequisite), strength, reason }]
  dependents: new Map(),  // topicId -> [{ id (dependent), strength, reason }]
  bySubject: new Map(),   // subject -> [topics sorted]
  byGrade: new Map(),     // subject -> Map(grade -> [topics])
  aliases: new Map(),     // old id -> [target ids]
  crossLinks: new Map(),  // topicId -> [{ id, subjectName, name }]
  stats: null,
  qindex: null,
};

let corePromise = null;

async function getJSON(path) {
  const res = await fetch(path, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

export function loadCore() {
  if (!corePromise) corePromise = (async () => {
    const base = './data/';
    const [topics, deps, stats, idAliases, aiLinks, codingLinks, qindex] = await Promise.all([
      getJSON(base + 'topics.json'),
      getJSON(base + 'dependencies.json'),
      getJSON(base + 'stats.json'),
      getJSON(base + 'id-aliases.json'),
      getJSON(base + 'ai-literacy-cross-links.json').catch(() => ({ links: [] })),
      getJSON(base + 'coding-cross-links.json').catch(() => ({ links: [] })),
      getJSON(base + 'questions/index.json'),
    ]);

    core.topics = topics;
    topics.forEach((t, i) => { t._i = i; core.byId.set(t.id, t); });

    // aliases
    for (const [oldId, rec] of Object.entries((idAliases && idAliases.aliases) || {})) {
      core.aliases.set(oldId, rec.targets || []);
    }

    // dependency maps
    for (const d of deps) {
      if (!core.byId.has(d.topicId) || !core.byId.has(d.prerequisiteId)) continue;
      if (!core.prereqs.has(d.topicId)) core.prereqs.set(d.topicId, []);
      core.prereqs.get(d.topicId).push({ id: d.prerequisiteId, strength: d.strength, reason: d.reason || '' });
      if (!core.dependents.has(d.prerequisiteId)) core.dependents.set(d.prerequisiteId, []);
      core.dependents.get(d.prerequisiteId).push({ id: d.topicId, strength: d.strength, reason: d.reason || '' });
    }
    // hard prerequisites first
    for (const list of core.prereqs.values()) {
      list.sort((a, b) => (a.strength === b.strength ? 0 : a.strength === 'hard' ? -1 : 1));
    }
    for (const list of core.dependents.values()) {
      list.sort((a, b) => (a.strength === b.strength ? 0 : a.strength === 'hard' ? -1 : 1));
    }

    // cross-subject links (both directions)
    const addLink = (fromId, toId, subjName) => {
      const t = core.byId.get(toId);
      if (!t) return;
      if (!core.crossLinks.has(fromId)) core.crossLinks.set(fromId, []);
      core.crossLinks.get(fromId).push({ id: toId, subjectName: subjName, name: t.name });
    };
    for (const l of (aiLinks.links || [])) {
      addLink(l.aiTopicId, l.linkedTopicId, l.linkedSubject);
      addLink(l.linkedTopicId, l.aiTopicId, '人工智能素养');
    }
    for (const l of (codingLinks.links || [])) {
      addLink(l.codingTopicId, l.linkedTopicId, l.linkedSubject);
      addLink(l.linkedTopicId, l.codingTopicId, '编程');
    }

    // per-subject sorted lists
    for (const t of topics) {
      const s = subjectOf(t);
      if (!core.bySubject.has(s)) core.bySubject.set(s, []);
      core.bySubject.get(s).push(t);
    }
    for (const [s, list] of core.bySubject) {
      list.sort((a, b) => (a.grade - b.grade) || (SEM_ORDER[a.semester] - SEM_ORDER[b.semester]) || (a._i - b._i));
      const gm = new Map();
      for (const t of list) {
        if (!gm.has(t.grade)) gm.set(t.grade, []);
        gm.get(t.grade).push(t);
      }
      core.byGrade.set(s, gm);
    }

    core.stats = stats;
    core.qindex = qindex;
    core.loaded = true;
    return core;
  })();
  return corePromise;
}

export function subjectOf(t) { return (t && t.subject) || 'math'; }

export function subjectFromId(id) {
  const t = core.byId.get(id);
  if (t) return subjectOf(t);
  const p = String(id).split('_')[0];
  const map = {
    cnm: 'math', cnc: 'chinese', cne: 'english', cnp: 'physics', cnk: 'chemistry',
    cnb: 'biology', cnh: 'history', cng: 'geography', cnd: 'morality', cns: 'science',
    cnz: 'politics', cna: 'ai_literacy', cnpr: 'coding',
  };
  return map[p] || 'math';
}

export function resolveAlias(id) {
  return core.aliases.get(id) || null;
}

// ---------- questions ----------
const questionsCache = new Map();
export function loadQuestions(subject) {
  const s = SUBJECT_MAP.has(subject) ? subject : 'math';
  if (!questionsCache.has(s)) {
    const info = (core.qindex && core.qindex.subjects && core.qindex.subjects[s]) || { file: s + '.json' };
    questionsCache.set(s, getJSON('./data/questions/' + info.file).then((arr) => {
      const byTopic = new Map();
      for (const q of arr) {
        if (!byTopic.has(q.topicId)) byTopic.set(q.topicId, []);
        byTopic.get(q.topicId).push(q);
      }
      return { list: arr, byTopic };
    }).catch((err) => {
      questionsCache.delete(s);
      throw err;
    }));
  }
  return questionsCache.get(s);
}

// ---------- standards ----------
let standardsPromise = null;
export function loadStandards() {
  if (!standardsPromise) {
    standardsPromise = getJSON('./data/standards.json').then((arr) => {
      const m = new Map();
      for (const it of arr) m.set(it.id, it);
      return m;
    }).catch((e) => { standardsPromise = null; throw e; });
  }
  return standardsPromise;
}

// ---------- grade books for home / diagnose ----------
// Returns [{grade, title, stage, count, topics, semesters: ['上','下']|['全'], total}]
export function booksOf(subject) {
  const list = core.bySubject.get(subject) || [];
  const gm = core.byGrade.get(subject) || new Map();
  if (subject === 'coding') {
    return [{ grade: null, title: '编程闯关', stage: 1, count: list.length, topics: list, semesters: [], total: list.length, special: true }];
  }
  const books = [];
  for (const grade of [...gm.keys()].sort((a, b) => a - b)) {
    const topics = gm.get(grade);
    const sems = [...new Set(topics.map((t) => t.semester))].sort((a, b) => SEM_ORDER[a] - SEM_ORDER[b]);
    books.push({
      grade,
      title: bookName(subject, grade),
      stage: stageOf(grade),
      count: topics.length,
      topics,
      semesters: sems,
      total: topics.length,
    });
  }
  return books;
}

export function topicsForGradeSemester(subject, grade, sem) {
  const list = (core.byGrade.get(subject) || new Map()).get(grade) || [];
  if (!sem) return list.slice();
  return list.filter((t) => t.semester === sem);
}

// ---------- localStorage helpers ----------
export function lsGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch { return fallback; }
}
export function lsSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); return true; } catch { return false; }
}
export function lsRemove(key) {
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}

export const DATA_VERSION = {
  commit: '64a1614',
  date: '2026-12-29',
  repo: 'michael526/cn-math-taxonomy',
};

export function getPreferredSubject() {
  const s = lsGet('kg.subject.v1', 'math');
  return SUBJECT_MAP.has(s) ? s : 'math';
}
export function setPreferredSubject(s) {
  if (SUBJECT_MAP.has(s)) lsSet('kg.subject.v1', s);
}

// ---------- misc ----------
export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// Insert an inline-SVG figure into a container and give it a sensible size
// (viewBox-only SVGs collapse to 0 width inside flex items otherwise).
export function setFigure(container, html, maxW = 560, maxH = 240) {
  container.innerHTML = html || '';
  const svg = container.querySelector('svg');
  if (!svg) return;
  const vb = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    const ratio = vb[2] / vb[3];
    const w = Math.min(maxW, ratio * maxH);
    svg.style.width = Math.round(w) + 'px';
    svg.style.height = 'auto';
  } else {
    svg.style.width = '100%';
    svg.style.height = 'auto';
  }
}

export function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function toast(msg) {
  const t = document.getElementById('toast');
  if (!t) return;
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove('show'), 2200);
}
