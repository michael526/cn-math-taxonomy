// graph.js — local prerequisite graph: data slice, layered layout, SVG render, pan/zoom.

import { core, stageOf } from './store.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Compute the local graph around `topicId`.
// depthUp: 1 | 2 | 3 | 'all' ; descendants are always 1 layer.
export function computeLocalGraph(topicId, depthUp, { maxNodes = 80 } = {}) {
  const anc = new Map([[topicId, 0]]); // id -> distance from target
  const queue = [topicId];
  while (queue.length) {
    const cur = queue.shift();
    const d = anc.get(cur);
    if (depthUp !== 'all' && d >= depthUp) continue;
    for (const p of core.prereqs.get(cur) || []) {
      if (!anc.has(p.id)) { anc.set(p.id, d + 1); queue.push(p.id); }
    }
  }
  const ancestorCount = anc.size - 1;
  if (depthUp === 'all' && anc.size > maxNodes) {
    return { tooMany: true, ancestorCount };
  }

  const nodes = [];
  for (const [id, d] of anc) {
    nodes.push({ id, level: d === 0 ? 0 : -d });
  }
  const desc = new Set();
  for (const dep of core.dependents.get(topicId) || []) {
    if (!dep || desc.has(dep.id) || anc.has(dep.id)) continue;
    if (!core.byId.has(dep.id)) continue;
    desc.add(dep.id);
    nodes.push({ id: dep.id, level: 1 });
  }

  const edges = [];
  const seen = new Set();
  for (const id of anc.keys()) {
    for (const p of core.prereqs.get(id) || []) {
      if (!anc.has(p.id)) continue;
      const key = p.id + '>' + id;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: p.id, to: id, strength: p.strength });
    }
  }
  for (const id of desc) {
    for (const p of core.prereqs.get(id) || []) {
      if (p.id === topicId) {
        const key = p.id + '>' + id;
        if (!seen.has(key)) { seen.add(key); edges.push({ from: p.id, to: id, strength: p.strength }); }
      }
    }
  }

  return { tooMany: false, nodes, edges, ancestorCount, targetId: topicId };
}

const CHAR_W = 13.5;
const PAD_X = 24;
const MIN_W = 86;
const MAX_W = 196;
const NODE_H = 36;
const ROW_GAP = 92;
const COL_GAP = 18;

export function layoutGraph(g) {
  const levels = [...new Set(g.nodes.map((n) => n.level))].sort((a, b) => a - b);
  const rows = new Map(levels.map((l) => [l, []]));
  const nodeById = new Map();
  for (const n of g.nodes) {
    const t = core.byId.get(n.id);
    n.topic = t;
    n.stage = t ? stageOf(t.grade) : 0;
    n.isTarget = n.id === g.targetId;
    n.w = Math.min(MAX_W, Math.max(MIN_W, PAD_X + Math.max(1, [...(t ? t.name : n.id)].length) * CHAR_W));
    n.h = NODE_H;
    rows.get(n.level).push(n);
    nodeById.set(n.id, n);
  }
  // initial order: grade then name
  for (const l of levels) {
    rows.get(l).sort((a, b) => ((a.topic ? a.topic.grade : 0) - (b.topic ? b.topic.grade : 0)) ||
      String(a.topic ? a.topic.name : '').localeCompare(String(b.topic ? b.topic.name : ''), 'zh'));
  }
  // adjacency
  const nb = new Map();
  const addNb = (a, b) => { if (!nb.has(a)) nb.set(a, new Set()); nb.get(a).add(b); };
  for (const e of g.edges) { addNb(e.from, e.to); addNb(e.to, e.from); }

  // barycenter sweeps (top -> down)
  for (let pass = 0; pass < 3; pass++) {
    for (let k = 1; k < levels.length; k++) {
      const prev = rows.get(levels[k - 1]);
      const prevIdx = new Map(prev.map((m, i) => [m.id, i]));
      const curIdx = new Map(rows.get(levels[k]).map((m, i) => [m.id, i]));
      const bary = (n) => {
        const ns = [...(nb.get(n.id) || [])].map((id) => prevIdx.get(id)).filter((v) => v !== undefined);
        if (!ns.length) return 1000 + (curIdx.get(n.id) || 0);
        return ns.reduce((a, b) => a + b, 0) / ns.length;
      };
      rows.get(levels[k]).sort((a, b) => bary(a) - bary(b));
    }
  }

  // coordinates — wrap wide levels into several sub-rows so a hub topic stays legible
  const MAX_ROW_W = 1150;
  let minX = Infinity; let maxX = -Infinity;
  let rowCount = 0;
  for (const l of levels) {
    const row = rows.get(l);
    const chunks = [];
    let cur = []; let curW = 0;
    for (const n of row) {
      const add = (cur.length ? COL_GAP : 0) + n.w;
      if (cur.length && curW + add > MAX_ROW_W) { chunks.push(cur); cur = []; curW = 0; }
      cur.push(n);
      curW += (cur.length > 1 ? COL_GAP : 0) + n.w;
    }
    if (cur.length) chunks.push(cur);
    for (const ch of chunks) {
      const totalW = ch.reduce((s, n) => s + n.w, 0) + COL_GAP * Math.max(0, ch.length - 1);
      let x = -totalW / 2;
      const y = rowCount * ROW_GAP;
      for (const n of ch) {
        n.x = x; n.y = y;
        minX = Math.min(minX, n.x); maxX = Math.max(maxX, n.x + n.w);
        x += n.w + COL_GAP;
      }
      rowCount++;
    }
  }

  const pad = 30;
  const dx = pad - minX;
  for (const n of g.nodes) { n.x += dx; n.y += pad; }
  const width = Math.max(200, (maxX - minX) + pad * 2);
  const height = Math.max(120, (rowCount - 1) * ROW_GAP + NODE_H + pad * 2);

  // display labels (truncate to fit)
  for (const n of g.nodes) {
    const full = n.topic ? n.topic.name : n.id;
    const maxChars = Math.max(2, Math.floor((n.w - PAD_X) / CHAR_W));
    const chars = [...full];
    n.fullName = full;
    n.label = chars.length > maxChars ? chars.slice(0, maxChars - 1).join('') + '…' : full;
  }

  return { ...g, width, height, nodeById };
}

export function renderGraph(host, g, { onSelect } = {}) {
  host.innerHTML = '';
  const uid = 'g' + Math.random().toString(36).slice(2, 8);
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'graph-svg');
  svg.setAttribute('viewBox', `0 0 ${g.width} ${g.height}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', '知识点的先修关系局部图（可拖动、缩放，点按节点切换）');

  const defs = document.createElementNS(SVG_NS, 'defs');
  for (const kind of ['hard', 'soft']) {
    const marker = document.createElementNS(SVG_NS, 'marker');
    marker.setAttribute('id', `${uid}-arrow-${kind}`);
    marker.setAttribute('viewBox', '0 0 10 10');
    marker.setAttribute('refX', '8');
    marker.setAttribute('refY', '5');
    marker.setAttribute('markerWidth', '7');
    marker.setAttribute('markerHeight', '7');
    marker.setAttribute('orient', 'auto-start-reverse');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', 'M 0 1 L 9 5 L 0 9 z');
    p.setAttribute('fill', 'var(--ink-4)');
    marker.appendChild(p);
    defs.appendChild(marker);
  }
  svg.appendChild(defs);

  const viewport = document.createElementNS(SVG_NS, 'g');
  svg.appendChild(viewport);

  // edges first so nodes draw on top
  const edgeLayer = document.createElementNS(SVG_NS, 'g');
  viewport.appendChild(edgeLayer);
  for (const e of g.edges) {
    const s = g.nodeById.get(e.from);
    const t = g.nodeById.get(e.to);
    if (!s || !t) continue;
    const path = document.createElementNS(SVG_NS, 'path');
    let d;
    if (Math.abs(s.y - t.y) < 4) {
      // same row: arc above the row
      const sx = s.x + s.w / 2; const sy = s.y;
      const tx2 = t.x + t.w / 2; const ty2 = t.y;
      const lift = Math.min(60, 26 + Math.abs(tx2 - sx) * 0.12);
      d = `M ${sx} ${sy} C ${sx} ${sy - lift}, ${tx2} ${ty2 - lift}, ${tx2} ${ty2 - 2}`;
    } else {
      const sx = s.x + s.w / 2; const sy = s.y + s.h;
      const tx2 = t.x + t.w / 2; const ty2 = t.y;
      const midY = (sy + ty2) / 2;
      d = `M ${sx} ${sy} C ${sx} ${midY}, ${tx2} ${midY}, ${tx2} ${ty2 - 2}`;
    }
    path.setAttribute('d', d);
    path.setAttribute('class', 'gedge' + (e.strength === 'soft' ? ' soft' : ''));
    path.setAttribute('marker-end', `url(#${uid}-arrow-${e.strength === 'soft' ? 'soft' : 'hard'})`);
    edgeLayer.appendChild(path);
  }

  const nodeLayer = document.createElementNS(SVG_NS, 'g');
  viewport.appendChild(nodeLayer);
  let moved = 0;
  for (const n of g.nodes) {
    const ng = document.createElementNS(SVG_NS, 'g');
    ng.setAttribute('class', `gnode s${n.stage}` + (n.isTarget ? ' is-target' : ''));
    ng.setAttribute('transform', `translate(${n.x},${n.y})`);
    ng.setAttribute('tabindex', '0');
    ng.setAttribute('role', 'button');
    ng.setAttribute('aria-label', `${n.fullName}（${n.isTarget ? '当前知识点' : n.level < 0 ? '先修' : '后继'}）`);
    ng.dataset.id = n.id;
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('width', n.w); rect.setAttribute('height', n.h); rect.setAttribute('rx', '10');
    ng.appendChild(rect);
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', n.w / 2); text.setAttribute('y', n.h / 2 + 4.6); text.setAttribute('text-anchor', 'middle');
    text.textContent = n.label;
    ng.appendChild(text);
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = n.fullName;
    ng.appendChild(title);
    ng.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (moved > 6) return;
      if (onSelect) onSelect(n.id);
    });
    ng.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); if (onSelect) onSelect(n.id); }
    });
    nodeLayer.appendChild(ng);
  }

  // pan / zoom
  let k = 1; let tx = 0; let ty = 0;
  const apply = () => viewport.setAttribute('transform', `translate(${tx} ${ty}) scale(${k})`);
  const clampK = (v) => Math.min(4, Math.max(0.45, v));
  const vbPoint = (clientX, clientY) => {
    const r = svg.getBoundingClientRect();
    return { x: (clientX - r.left) / r.width * g.width, y: (clientY - r.top) / r.height * g.height };
  };
  const zoomAt = (clientX, clientY, factor) => {
    const p = vbPoint(clientX, clientY);
    const nk = clampK(k * factor);
    tx = p.x - (p.x - tx) * (nk / k);
    ty = p.y - (p.y - ty) * (nk / k);
    k = nk;
    apply();
  };

  const pointers = new Map();
  let drag = null; let pinch = null;
  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      drag = { x: e.clientX, y: e.clientY, tx, ty };
      moved = 0;
      svg.classList.add('dragging');
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const anchor = vbPoint(mid.x, mid.y);
      pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), k, tx, ty, anchor };
      drag = null;
    }
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2 && pinch) {
      const [a, b] = [...pointers.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch.dist > 0) {
        const nk = clampK(pinch.k * (dist / pinch.dist));
        tx = pinch.anchor.x - (pinch.anchor.x - pinch.tx) * (nk / pinch.k);
        ty = pinch.anchor.y - (pinch.anchor.y - pinch.ty) * (nk / pinch.k);
        k = nk;
        apply();
      }
    } else if (pointers.size === 1 && drag) {
      const dx = e.clientX - drag.x; const dy = e.clientY - drag.y;
      moved = Math.max(moved, Math.hypot(dx, dy));
      const r = svg.getBoundingClientRect();
      tx = drag.tx + dx * (g.width / r.width);
      ty = drag.ty + dy * (g.height / r.height);
      apply();
    }
  });
  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) { drag = null; svg.classList.remove('dragging'); }
  };
  svg.addEventListener('pointerup', endPointer);
  svg.addEventListener('pointercancel', endPointer);
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 1 / 1.12);
  }, { passive: false });
  svg.addEventListener('dblclick', (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, 1.5); });

  host.appendChild(svg);

  const zoomBox = document.createElement('div');
  zoomBox.className = 'graph-zoom';
  const mkBtn = (label, title, fn) => {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = label; b.title = title; b.setAttribute('aria-label', title);
    b.addEventListener('click', fn);
    return b;
  };
  zoomBox.appendChild(mkBtn('+', '放大', () => zoomAt(svg.getBoundingClientRect().left + svg.getBoundingClientRect().width / 2, svg.getBoundingClientRect().top + svg.getBoundingClientRect().height / 2, 1.25)));
  zoomBox.appendChild(mkBtn('−', '缩小', () => zoomAt(svg.getBoundingClientRect().left + svg.getBoundingClientRect().width / 2, svg.getBoundingClientRect().top + svg.getBoundingClientRect().height / 2, 1 / 1.25)));
  zoomBox.appendChild(mkBtn('⤢', '适配画面', () => { k = 1; tx = 0; ty = 0; apply(); }));
  host.appendChild(zoomBox);

  return svg;
}
