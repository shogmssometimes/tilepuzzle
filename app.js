'use strict';

const COLS = 5, ROWS = 3, TOTAL = COLS * ROWS;

let pieces   = Array(TOTAL).fill(null); // {id, src, url, name}
let solIds   = new Set();               // piece ids of the 3 solution images
let phase    = 'setup';                 // 'setup' | 'play' | 'solved'
let markMode = false;
let dragFrom = null;
let pid      = 1;

const gridEl    = document.getElementById('grid');
const statusEl  = document.getElementById('status');
const markBtn   = document.getElementById('mark-btn');
const shareBtn  = document.getElementById('share-btn');
const startBtn  = document.getElementById('start-btn');
const shuffleBtn= document.getElementById('shuffle-btn');
const winEl     = document.getElementById('win');
const winTilesEl= document.getElementById('win-tiles');

/* ── Build grid ───────────────────────────────────────── */
const tiles = [];
for (let i = 0; i < TOTAL; i++) tiles.push(buildTile(i));

function buildTile(i) {
  const t = document.createElement('div');
  t.className = 'tile empty';
  t.dataset.i = i;

  const fi = document.createElement('input');
  fi.type = 'file'; fi.accept = 'image/*'; fi.hidden = true;
  fi.addEventListener('change', e => {
    const f = e.target.files[0];
    if (f) loadFile(i, f);
    fi.value = '';
  });

  t.innerHTML = `
    <img alt="" style="display:none"/>
    <div class="empty-icon">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2">
        <rect x="3" y="3" width="18" height="18" rx="2.5"/>
        <line x1="12" y1="8" x2="12" y2="16"/>
        <line x1="8" y1="12" x2="16" y2="12"/>
      </svg>
    </div>
    <div class="upload-panel">
      <button class="sm-btn file-btn">&#128193; File</button>
      <button class="sm-btn url-btn">&#128279; URL</button>
    </div>
    <div class="url-panel" style="display:none">
      <input class="url-input" type="url" placeholder="https://i.imgur.com/&#8230;" autocomplete="off"/>
      <div class="url-row">
        <button class="sm-btn url-load">Load</button>
        <button class="sm-btn url-cancel">&#10005;</button>
      </div>
    </div>
    <div class="replace-hud" style="display:none">
      <button class="sm-btn replace-btn">&#8593; Replace</button>
    </div>
    <div class="play-hud" style="display:none">
      <button class="arr left-btn">&#8592;</button>
      <button class="arr right-btn">&#8594;</button>
    </div>`;

  t.appendChild(fi);

  t.querySelector('.file-btn').addEventListener('click', e => { e.stopPropagation(); fi.click(); });
  t.querySelector('.url-btn').addEventListener('click', e => { e.stopPropagation(); showUrlPanel(i); });

  const urlInput = t.querySelector('.url-input');
  const doLoad   = () => { const u = urlInput.value.trim(); if (u) loadUrl(i, u); hideUrlPanel(i); };

  t.querySelector('.url-load').addEventListener('click',   e => { e.stopPropagation(); doLoad(); });
  t.querySelector('.url-cancel').addEventListener('click', e => { e.stopPropagation(); hideUrlPanel(i); });
  urlInput.addEventListener('keydown', e => {
    if (e.key === 'Enter')  { e.stopPropagation(); doLoad(); }
    if (e.key === 'Escape') { e.stopPropagation(); hideUrlPanel(i); }
  });
  urlInput.addEventListener('click', e => e.stopPropagation());

  t.querySelector('.replace-btn').addEventListener('click', e => { e.stopPropagation(); if (phase === 'setup') fi.click(); });
  t.querySelector('.left-btn').addEventListener('click',  e => { e.stopPropagation(); shiftTile(i, -1); });
  t.querySelector('.right-btn').addEventListener('click', e => { e.stopPropagation(); shiftTile(i,  1); });

  t.addEventListener('click', e => {
    if (e.target.closest('.sm-btn,.arr,.url-input')) return;
    if (phase === 'setup' && markMode && pieces[i]) toggleMark(i);
  });

  /* drag */
  t.addEventListener('dragstart', e => {
    if (phase !== 'play' || !pieces[i]) { e.preventDefault(); return; }
    dragFrom = i; e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(i));
  });
  t.addEventListener('dragover', e => {
    if (phase !== 'play' || dragFrom === null || !sameRow(dragFrom, i)) return;
    e.preventDefault(); t.classList.add('drag-over');
  });
  t.addEventListener('dragleave', () => t.classList.remove('drag-over'));
  t.addEventListener('drop', e => {
    e.preventDefault(); t.classList.remove('drag-over');
    if (dragFrom === null || dragFrom === i || !sameRow(dragFrom, i)) { dragFrom = null; return; }
    swp(dragFrom, i); dragFrom = null; render(); checkWin();
  });
  t.addEventListener('dragend', () => { dragFrom = null; t.classList.remove('drag-over'); });

  gridEl.appendChild(t);
  return t;
}

/* ── URL panel helpers ── */
function showUrlPanel(i) {
  const t = tiles[i];
  t.querySelector('.url-panel').style.display = 'flex';
  t.querySelector('.url-input').focus();
  Object.assign(t.querySelector('.upload-panel').style, { opacity: '0', pointerEvents: 'none' });
}
function hideUrlPanel(i) {
  const t = tiles[i];
  t.querySelector('.url-panel').style.display = 'none';
  t.querySelector('.url-input').value = '';
  Object.assign(t.querySelector('.upload-panel').style, { opacity: '', pointerEvents: '' });
}

/* ── Loading ── */
function loadFile(idx, file) {
  const r = new FileReader();
  r.onload = () => setPiece(idx, { id: pid++, src: r.result, url: null, name: file.name });
  r.readAsDataURL(file);
}

// Resolve any Imgur page/album URL to a direct i.imgur.com link.
// Patterns handled:
//   https://imgur.com/a/HASH          — album  (fetches first image via API)
//   https://imgur.com/gallery/HASH    — gallery single
//   https://imgur.com/HASH            — single image page
//   https://i.imgur.com/HASH.ext      — already direct, pass through
const IMGUR_CLIENT_ID = '546c25a59c58ad7';

async function resolveImgurUrl(raw) {
  if (/^https?:\/\/i\.imgur\.com\//i.test(raw)) return raw;

  const albumMatch = raw.match(/imgur\.com\/a\/([A-Za-z0-9]+)/i);
  if (albumMatch) {
    try {
      const res  = await fetch(`https://api.imgur.com/3/album/${albumMatch[1]}/images`,
        { headers: { Authorization: `Client-ID ${IMGUR_CLIENT_ID}` } });
      const data = await res.json();
      if (data.success && data.data.length > 0) return data.data[0].link;
    } catch { /* fall through */ }
    return null;
  }

  const singleMatch = raw.match(/imgur\.com\/(?:gallery\/)?([A-Za-z0-9]+)$/i);
  if (singleMatch) return `https://i.imgur.com/${singleMatch[1]}.jpg`;

  return raw; // non-imgur URL — pass through unchanged
}

async function loadUrl(idx, raw) {
  let parsed;
  try { parsed = new URL(raw); } catch { setStatus('Invalid URL.'); return; }
  if (!/^https?:$/.test(parsed.protocol)) { setStatus('URL must start with https://'); return; }

  setStatus('Resolving image…');
  const resolved = await resolveImgurUrl(raw);
  if (!resolved) { setStatus('Could not resolve that Imgur link. Make sure it is a public album or image.'); return; }

  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload  = () => {
    const name = resolved.split('/').pop().split('?')[0] || 'image';
    setPiece(idx, { id: pid++, src: resolved, url: resolved, name });
    setStatus('');
  };
  img.onerror = () => setStatus('Could not load image. If it is an Imgur album, make sure it is set to public.');
  img.src = resolved;
}

function setPiece(idx, piece) {
  const old = pieces[idx];
  if (old && solIds.has(old.id)) solIds.delete(old.id);
  pieces[idx] = piece;
  markBtn.disabled = pieces.filter(Boolean).length < 3;
  render(); updateStatus();
}

/* ── Mark / Solution ── */
function toggleMark(idx) {
  const p = pieces[idx]; if (!p) return;
  if (solIds.has(p.id)) {
    solIds.delete(p.id);
  } else {
    if (solIds.size >= 3) { setStatus('Only 3 solution tiles allowed.'); return; }
    solIds.add(p.id);
  }
  startBtn.disabled = solIds.size !== 3;
  shareBtn.style.display = solIds.size === 3 ? '' : 'none';
  render(); updateStatus();
}

/* ── Toolbar controls ── */
markBtn.addEventListener('click', () => {
  if (phase !== 'setup') return;
  markMode = !markMode;
  markBtn.textContent = markMode ? '\u2715 Mark Mode: ON' : '\u2734 Mark Solution';
  markBtn.classList.toggle('on', markMode);
  updateStatus();
});

startBtn.addEventListener('click', () => { if (phase === 'setup' && solIds.size === 3) beginPlay(); });
shuffleBtn.addEventListener('click', () => { if (phase !== 'play') return; shuffleAll(); render(); checkWin(); });
shareBtn.addEventListener('click', copyShareLink);
document.getElementById('replay-btn').addEventListener('click', () => location.reload());

/* ── Play ── */
function beginPlay() {
  phase = 'play'; markMode = false;
  markBtn.classList.remove('on');
  shuffleAll();
  gridEl.classList.add('playing');
  markBtn.style.display = 'none';
  startBtn.style.display = 'none';
  shareBtn.style.display = 'none';
  shuffleBtn.style.display = '';
  setStatus('Drag tiles left or right, or use the \u2190 \u2192 arrows on hover.');
  render(); checkWin();
}

function shuffleAll() {
  for (let r = 0; r < ROWS; r++) {
    const s = r * COLS;
    const row = pieces.slice(s, s + COLS);
    fisher(row);
    row.forEach((p, c) => pieces[s + c] = p);
  }
}

function fisher(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

function swp(a, b) { [pieces[a], pieces[b]] = [pieces[b], pieces[a]]; }

function shiftTile(i, d) {
  if (phase !== 'play') return;
  const nb = i + d;
  if (nb < 0 || nb >= TOTAL || Math.floor(i / COLS) !== Math.floor(nb / COLS)) return;
  swp(i, nb); render(); checkWin();
}

function sameRow(a, b) { return Math.floor(a / COLS) === Math.floor(b / COLS); }

/* ── Win check ── */
function checkWin() {
  if (phase !== 'play' || solIds.size !== 3) return;
  const ids = [...solIds];
  for (let r = 0; r < ROWS; r++) {
    const s = r * COLS;
    const row = pieces.slice(s, s + COLS);
    for (let i = 0; i <= COLS - 3; i++) {
      const w = row.slice(i, i + 3);
      if (w.some(p => !p)) continue;
      const wset = new Set(w.map(p => p.id));
      if (ids.every(id => wset.has(id)) && wset.size === ids.length) {
        triggerWin(w, s + i); return;
      }
    }
  }
}

/* ── Lock-in animation ── */
function triggerWin(group, startIdx) {
  phase = 'solved';
  const winTileEls = group.map((_, k) => tiles[startIdx + k]);
  gridEl.classList.add('solving');
  winTileEls.forEach(t => t.classList.add('win-tile'));
  setTimeout(() => lockBorderAnim(winTileEls, group), 320);
}

function lockBorderAnim(winTileEls, group) {
  const rects = winTileEls.map(t => t.getBoundingClientRect());
  const PAD = 8, R = 10, DURATION = 1400;

  const x = rects[0].left - PAD;
  const y = rects[0].top  - PAD;
  const w = rects[rects.length - 1].right - rects[0].left + PAD * 2;
  const h = rects[0].bottom - rects[0].top + PAD * 2;
  const perim = 2 * (w + h);

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:100;overflow:visible';

  const mkRect = (stroke, sw, opacity) => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    el.setAttribute('x', x);         el.setAttribute('y', y);
    el.setAttribute('width', w);     el.setAttribute('height', h);
    el.setAttribute('rx', R);
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', stroke);
    el.setAttribute('stroke-width', sw);
    el.setAttribute('stroke-dasharray', perim);
    el.setAttribute('stroke-dashoffset', perim);
    if (opacity) el.setAttribute('opacity', opacity);
    return el;
  };

  const glow   = mkRect('#c49020', 10, '0.18');
  const border = mkRect('#c49020', 2.5);

  /* corner L-brackets */
  const CL = 20;
  const corners = [
    [x,     y,     1,  1],
    [x + w, y,    -1,  1],
    [x,     y + h, 1, -1],
    [x + w, y + h,-1, -1],
  ];
  const bracketG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  bracketG.setAttribute('opacity', '0');
  bracketG.style.transition = 'opacity 0.3s ease';
  corners.forEach(([cx, cy, dx, dy]) => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', `M${cx + dx * CL},${cy} L${cx},${cy} L${cx},${cy + dy * CL}`);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', '#fde08a');
    p.setAttribute('stroke-width', '3');
    p.setAttribute('stroke-linecap', 'square');
    bracketG.appendChild(p);
  });

  svg.appendChild(glow);
  svg.appendChild(border);
  svg.appendChild(bracketG);
  document.body.appendChild(svg);

  /* kick off the draw */
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const ease = `stroke-dashoffset ${DURATION}ms cubic-bezier(0.35,0,0.15,1)`;
    border.style.transition = ease;
    glow.style.transition   = ease;
    border.style.strokeDashoffset = '0';
    glow.style.strokeDashoffset   = '0';

    /* when border closes: brackets + flash */
    setTimeout(() => {
      bracketG.setAttribute('opacity', '1');

      winTileEls.forEach(t => {
        t.classList.add('flash');
        setTimeout(() => t.classList.remove('flash'), 220);
      });

      /* border pulse bright then settle */
      [border, glow].forEach(el => el.setAttribute('stroke', '#fde08a'));
      setTimeout(() => [border, glow].forEach(el => el.setAttribute('stroke', '#c49020')), 260);

    }, DURATION + 40);

    /* win overlay */
    setTimeout(() => showWinOverlay(group), DURATION + 1100);
  }));
}

function showWinOverlay(group) {
  winTilesEl.innerHTML = '';
  group.forEach(p => {
    const img = document.createElement('img');
    img.src = p.src; img.alt = '';
    winTilesEl.appendChild(img);
  });

  document.querySelectorAll('#win-title span').forEach((s, i) => {
    s.style.animationDelay = `${i * 0.07}s`;
  });

  winEl.classList.add('show');
  requestAnimationFrame(() => requestAnimationFrame(() => winEl.classList.add('visible')));
}

/* ── Share / permalink ── */
function copyShareLink() {
  const solIndices = [];
  pieces.forEach((p, i) => { if (p && solIds.has(p.id)) solIndices.push(i); });

  const fileUploads = solIndices.filter(i => pieces[i] && !pieces[i].url);
  if (fileUploads.length) {
    setStatus('Share links require URL-sourced images. Upload to imgur.com first, then paste the direct image URL here.');
    return;
  }

  const state = { v: 1, t: pieces.map(p => p ? (p.url || null) : null), s: solIndices };
  let encoded;
  try { encoded = btoa(encodeURIComponent(JSON.stringify(state))); }
  catch { setStatus('Error encoding state.'); return; }

  const link = `${location.origin}${location.pathname}#${encoded}`;
  history.replaceState(null, '', `#${encoded}`);

  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(link)
      .then(() => setStatus('Link copied! Anyone who opens it will land straight into play mode.'))
      .catch(() => prompt('Copy this share link:', link));
  } else {
    prompt('Copy this share link:', link);
  }
}

/* ── Load from URL hash ── */
async function loadFromHash() {
  const hash = location.hash.slice(1);
  if (!hash) return false;

  let state;
  try { state = JSON.parse(decodeURIComponent(atob(hash))); }
  catch { location.hash = ''; return false; }

  if (!state || state.v !== 1 || !Array.isArray(state.t) || !Array.isArray(state.s)) {
    location.hash = ''; return false;
  }

  showLoader('Loading puzzle\u2026');

  await Promise.all(state.t.map((url, i) => {
    if (!url) return Promise.resolve();
    return new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload  = () => { pieces[i] = { id: pid++, src: url, url, name: url.split('/').pop() || 'image' }; resolve(); };
      img.onerror = () => resolve();
      img.src = url;
    });
  }));

  state.s.forEach(idx => { if (pieces[idx]) solIds.add(pieces[idx].id); });

  if (solIds.size !== 3) {
    hideLoader();
    setStatus('Shared puzzle has an invalid solution — opening in setup mode.');
    render(); return false;
  }

  // Start play immediately (hides markers) then fade out loader
  beginPlay();
  hideLoader();
  return true;
}

/* ── Render ── */
function render() {
  tiles.forEach((t, i) => {
    const p      = pieces[i];
    const img    = t.querySelector('img');
    const empty  = t.querySelector('.empty-icon');
    const repHud = t.querySelector('.replace-hud');
    const playH  = t.querySelector('.play-hud');
    const lb     = t.querySelector('.left-btn');
    const rb     = t.querySelector('.right-btn');
    const col    = i % COLS;

    // Always close any open URL input panel
    t.querySelector('.url-panel').style.display = 'none';
    Object.assign(t.querySelector('.upload-panel').style, { opacity: '', pointerEvents: '' });

    if (p) {
      img.src = p.src; img.style.display = 'block';
      empty.style.display = 'none';
      t.classList.remove('empty');
      t.draggable = phase === 'play';
      repHud.style.display = phase === 'setup' ? '' : 'none';
      playH.style.display  = phase === 'play'  ? '' : 'none';
    } else {
      img.removeAttribute('src'); img.style.display = 'none';
      empty.style.display = phase === 'setup' ? '' : 'none';
      t.classList.toggle('empty', phase === 'setup');
      t.draggable = false;
      repHud.style.display = 'none';
      playH.style.display  = 'none';
    }

    const isMark = Boolean(p && solIds.has(p.id));
    t.classList.toggle('marked', isMark);

    let star = t.querySelector('.star');
    if (isMark) {
      if (!star) { star = document.createElement('div'); star.className = 'star'; star.textContent = '\u2605'; t.appendChild(star); }
    } else {
      star?.remove();
    }

    t.style.cursor = (phase === 'setup' && markMode && p) ? 'pointer'
                   : (p && phase === 'play')              ? 'grab'
                   : '';
    if (lb) lb.disabled = col === 0;
    if (rb) rb.disabled = col === COLS - 1;
  });
}

/* ── Helpers ── */
function setStatus(msg) { statusEl.textContent = msg; }

function updateStatus() {
  if (phase !== 'setup') return;
  const n = pieces.filter(Boolean).length, m = solIds.size;
  if (markMode)     setStatus(`Mark mode ON \u2014 click a tile to designate it as part of the solution. ${m}/3 marked.`);
  else if (m === 3) setStatus('3 tiles marked. Press Play when ready, or copy the share link.');
  else if (n >= 3)  setStatus(`${n} tiles uploaded. Enable Mark Solution and pick 3.`);
  else              setStatus(`${n} tile${n !== 1 ? 's' : ''} uploaded. Click any empty tile to add an image.`);
}

/* ── Loading overlay ── */
function showLoader(msg) {
  let el = document.getElementById('loader');
  if (!el) {
    el = document.createElement('div');
    el.id = 'loader';
    el.style.cssText = 'position:fixed;inset:0;z-index:300;background:#0c0b0e;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;transition:opacity .4s ease';
    el.innerHTML = `<svg width="48" height="48" viewBox="0 0 48 48" fill="none" style="animation:spin 1.2s linear infinite"><circle cx="24" cy="24" r="20" stroke="#2e2a24" stroke-width="4"/><path d="M24 4a20 20 0 0 1 20 20" stroke="#c49020" stroke-width="4" stroke-linecap="round"/></svg><div style="font-size:.78rem;letter-spacing:.12em;text-transform:uppercase;color:#3e3a34">${msg}</div><style>@keyframes spin{to{transform:rotate(360deg)}}</style>`;
    document.body.appendChild(el);
  } else {
    el.querySelector('div').textContent = msg;
    el.style.opacity = '1';
    el.style.pointerEvents = 'auto';
  }
}
function hideLoader() {
  const el = document.getElementById('loader');
  if (!el) return;
  el.style.opacity = '0';
  el.style.pointerEvents = 'none';
  setTimeout(() => el.remove(), 420);
}

/* ── Service Worker ── */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

/* ── Init ── */
(async () => {
  const loaded = await loadFromHash();
  if (!loaded) { render(); updateStatus(); }
})();
