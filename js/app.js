// ChefE: recetario trilingüe (FR/ES/EN) con sincronización desde Google Drive.
import { UI, UNITS, LANGS } from './i18n.js';
import { recipesDb, meta, cachedImage, storeImage, prefs } from './store.js';
import * as drive from './drive.js';
import { scaleMode, scaleValue, isBaking } from './scale.js';
import { AI_PROMPT, parseRecipeText, slug } from './aiprompt.js';
import { openEditor } from './editor.js';

const VERSION = '1.4.0';
// ID de cliente OAuth público del proyecto ChefE en Google Cloud (no es un secreto).
const DEFAULT_CLIENT_ID = '759583566915-03k1do31b1fg141ldau1s6drtfodc652.apps.googleusercontent.com';
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const LOCALE = { es: 'es', fr: 'fr-FR', en: 'en-GB' };

const guessLang = () => { const l = (navigator.language || 'es').slice(0, 2); return LANGS.includes(l) ? l : 'es'; };
const S = {
  lang: prefs.get('lang', guessLang()),
  theme: prefs.get('theme', 'auto'),
  scale: prefs.get('scale', 1),
  wake: prefs.get('wake', false),
  showSample: prefs.get('showSample', true),
  clientId: prefs.get('clientId', '') || DEFAULT_CLIENT_ID,
  recipes: [], sample: null, images: {},
  q: '', tag: null, servings: {}, done: {}, used: {}, cur: {}, tab: 'steps',
  timers: [], syncing: false,
};

// Texto en el idioma elegido, con respaldo en los otros.
const tr = (o, lang = S.lang) => o == null ? '' : typeof o !== 'object' ? String(o) : (o[lang] || o.es || o.en || o.fr || Object.values(o)[0] || '');
const tagKey = t => typeof t === 'object' ? (t.es || t.en || t.fr || '') : String(t);
const ui = k => UI[S.lang][k] ?? UI.es[k] ?? k;

/* ---------- arranque ---------- */
applyLook();
renderLangs();
init();

async function init() {
  try {
    const r = await fetch('samples/tarte-tatin.json');
    S.sample = Object.assign(await r.json(), { _src: 'sample' });
  } catch { /* sin ejemplo */ }
  S.images = (await meta.get('images').catch(() => null)) || {};
  await loadRecipes();
  route();
  window.addEventListener('hashchange', route);
  if (prefs.get('driveLinked', false) && drive.tokenValid() && navigator.onLine) sync(false);
  markSync();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

async function loadRecipes() {
  let list = [];
  try { list = await recipesDb.all(); } catch {}
  if (S.sample && S.showSample && !list.some(r => r.id === S.sample.id)) list.push(S.sample);
  list.sort((a, b) => tr(a.title).localeCompare(tr(b.title), S.lang));
  S.recipes = list;
}
const findRecipe = id => S.recipes.find(r => r.id === id) || (S.sample?.id === id ? S.sample : null);

/* ---------- apariencia e idioma ---------- */
function applyLook() {
  const root = document.documentElement;
  if (S.theme === 'auto') delete root.dataset.theme; else root.dataset.theme = S.theme;
  root.style.fontSize = (S.scale * 100) + '%';
  root.lang = S.lang;
  $('meta[name=theme-color]').content = S.theme === 'einkbw' ? '#ffffff' : '#D63A2F';
}
function renderLangs() {
  $('#langs').innerHTML = LANGS.map(l => `<button type="button" data-lang="${l}" aria-pressed="${l === S.lang}">${l.toUpperCase()}</button>`).join('');
  $('#syncBtn').setAttribute('aria-label', ui('sync'));
  drawWake();
  $('#settingsBtn').setAttribute('aria-label', ui('settings'));
  $('#installBtn').textContent = ui('install');
}
$('#langs').addEventListener('click', e => {
  const b = e.target.closest('[data-lang]'); if (!b) return;
  S.lang = b.dataset.lang; prefs.set('lang', S.lang);
  applyLook(); renderLangs(); hideTip(); route(true);
});

/* ---------- rutas ---------- */
let lastView = '', editor = null;
function route(keepScroll) {
  const h = decodeURIComponent(location.hash.slice(1));
  if (editor && h !== lastView) {
    // Salir del editor con cambios sin guardar: se pide confirmación.
    if (editor.isDirty() && !confirm(ui('edLeave'))) { history.replaceState(null, '', '#' + lastView); return; }
    editor.close(); editor = null;
  }
  if (editor) return; // mismo editor abierto (p. ej. tras sincronizar): no se redibuja para no perder lo escrito
  const y = window.scrollY;
  const panes = [...document.querySelectorAll('#view .pane')].map(x => x.scrollTop);
  document.body.classList.toggle('in-recipe', h.startsWith('r/'));
  if (h === 'settings') renderSettings();
  else if (h === 'add') renderAdd();
  else if (h === 'new') renderEditor(null);
  else if (h.startsWith('edit/')) renderEditor(h.slice(5));
  else if (h.startsWith('r/')) renderRecipe(h.slice(2));
  else renderLibrary();
  if (keepScroll === true && lastView === h) { window.scrollTo(0, y); document.querySelectorAll('#view .pane').forEach((x, i) => { x.scrollTop = panes[i] || 0; }); }
  else if (lastView !== h) window.scrollTo(0, 0);
  lastView = h;
}

/* ---------- biblioteca ---------- */
function searchable(r) {
  if (!r._idx) {
    const parts = [r.title, r.summary, ...(r.tags || [])];
    for (const g of r.ingredients || []) for (const it of g.items || []) parts.push(it.name);
    r._idx = norm(parts.map(p => typeof p === 'object' ? Object.values(p || {}).join(' ') : p).join(' '));
  }
  return r._idx;
}
function fmtTime(m) {
  if (!m) return '';
  const h = Math.floor(m / 60), mm = m % 60;
  return h ? `${h} ${ui('h')}${mm ? ' ' + mm : ''}` : `${mm} ${ui('min')}`;
}
function renderLibrary() {
  document.title = 'ChefE';
  const tagMap = new Map();
  for (const r of S.recipes) for (const t of r.tags || []) tagMap.set(tagKey(t), tr(t));
  const tags = [...tagMap].sort((a, b) => a[1].localeCompare(b[1], S.lang));
  $('#view').innerHTML = `<div class="wrap">
    <div class="lib-head"><h1>${esc(ui('library'))}</h1><span class="count" id="count"></span><a class="btn ghost add" href="#add">+ ${esc(ui('addRecipe'))}</a></div>
    <input class="search" id="q" type="search" placeholder="${esc(ui('search'))}" value="${esc(S.q)}" autocomplete="off">
    ${tags.length ? `<div class="chips" id="tags"><button class="chip" data-tag="" aria-pressed="${!S.tag}">${esc(ui('all'))}</button>${tags.map(([k, l]) => `<button class="chip" data-tag="${esc(k)}" aria-pressed="${S.tag === k}">${esc(l)}</button>`).join('')}</div>` : '<div style="height:16px"></div>'}
    <div class="grid" id="grid"></div></div>`;
  drawGrid();
  $('#q').addEventListener('input', e => { S.q = e.target.value; drawGrid(); });
  $('#tags')?.addEventListener('click', e => {
    const b = e.target.closest('[data-tag]'); if (!b) return;
    S.tag = b.dataset.tag || null;
    for (const c of $('#tags').children) c.setAttribute('aria-pressed', String((c.dataset.tag || null) === S.tag));
    drawGrid();
  });
}
function drawGrid() {
  const q = norm(S.q).trim().split(/\s+/).filter(Boolean);
  const list = S.recipes.filter(r => (!S.tag || (r.tags || []).some(t => tagKey(t) === S.tag)) && q.every(w => searchable(r).includes(w)));
  $('#count').textContent = `${list.length} ${ui(list.length === 1 ? 'recipe' : 'recipes')}`;
  const grid = $('#grid');
  if (!S.recipes.length) { grid.outerHTML = `<p class="empty" id="grid">${esc(ui('empty'))}</p>`; return; }
  if (!list.length) { grid.innerHTML = `<p class="empty">${esc(ui('noMatch'))}</p>`; return; }
  grid.innerHTML = list.map(r => `<a class="card" href="#r/${encodeURIComponent(r.id)}">
    <div class="cov">${r.cover ? `<img class="pic" data-ref="${esc(r.cover)}" data-rid="${esc(r.id)}" alt="">` : `<span class="ph">${esc(tr(r.title).slice(0, 1))}</span>`}</div>
    <div class="txt"><h2>${esc(tr(r.title))}</h2><p>${esc(tr(r.summary))}</p>
    <div class="meta">${r.time?.total ? `<span>${esc(fmtTime(r.time.total))}</span>` : ''}${r.servings ? `<span>${r.servings} ${esc(ui('servings'))}</span>` : ''}
    ${r._src === 'sample' ? `<span class="badge">${esc(ui('sample'))}</span>` : r._src === 'local' ? `<span class="badge">${esc(r._pending ? ui('pending') : ui('local'))}</span>` : ''}</div></div></a>`).join('');
  hydrateImages(grid);
}

/* ---------- imágenes ---------- */
const blobUrls = new Map();
async function imageUrl(r, ref) {
  if (/^(https?:|data:|blob:)/i.test(ref)) return ref;
  if (r._src === 'sample') return 'samples/img/' + ref;
  const id = S.images[ref] || S.images['imagenes/' + ref];
  if (!id) return r.id === S.sample?.id ? 'samples/img/' + ref : null; // copia editada de la receta de ejemplo
  if (blobUrls.has(id)) return blobUrls.get(id);
  let blob = await cachedImage(id);
  if (!blob && drive.tokenValid()) {
    try { blob = await drive.download(id); await storeImage(id, blob); } catch {}
  }
  if (!blob) return null;
  const u = URL.createObjectURL(blob); blobUrls.set(id, u); return u;
}
function hydrateImages(root) {
  for (const img of root.querySelectorAll('img[data-ref]')) {
    const r = findRecipe(img.dataset.rid); if (!r) continue;
    imageUrl(r, img.dataset.ref).then(u => { if (u) img.src = u; else img.closest('figure,.cov')?.classList.add('noimg'); });
  }
}

/* ---------- cantidades ---------- */
const FRACS = [[0, ''], [1 / 8, '⅛'], [1 / 4, '¼'], [1 / 3, '⅓'], [1 / 2, '½'], [2 / 3, '⅔'], [3 / 4, '¾'], [1, '']];
const METRIC = ['g', 'kg', 'mg', 'ml', 'cl', 'dl', 'l', 'oz', 'lb'];
function fmtNum(v, unit) {
  const loc = LOCALE[S.lang];
  if (METRIC.includes(unit)) {
    if (unit === 'g' || unit === 'ml') v = v >= 100 ? Math.round(v / 5) * 5 : v >= 10 ? Math.round(v) : Math.round(v * 10) / 10;
    else v = Math.round(v * 100) / 100;
    return v.toLocaleString(loc);
  }
  const whole = Math.floor(v + 1e-9), rem = v - whole;
  let best = FRACS[0], bd = 1;
  for (const f of FRACS) { const d = Math.abs(rem - f[0]); if (d < bd) { bd = d; best = f; } }
  if (bd > 0.07 && v >= 10) return String(Math.round(v));
  const w = best[0] === 1 ? whole + 1 : whole;
  return best[1] ? (w ? `${w} ${best[1]}` : best[1]) : String(w);
}
// Cantidad escalada con criterio (ver js/scale.js). Devuelve { text, adj, half }.
function qtyInfo(it, f, baking) {
  if (it.unit === 'to_taste') return { text: unitText(it.unit, 1), adj: false };
  if (it.qty == null) return { text: '', adj: false };
  const mode = scaleMode(it, baking);
  const q = (Array.isArray(it.qty) ? it.qty : [it.qty]).map(v => scaleValue(v, f, mode));
  const n = q.map(x => fmtNum(x.v, it.unit)).join('–');
  const max = q[q.length - 1].v;
  const adj = q.some(x => x.adj);
  const half = mode === 'whole' && q.some(x => x.v % 1 === 0.5);
  return { text: it.unit ? `${n} ${unitText(it.unit, max)}` : n, adj, half };
}
const qtyText = (it, f, baking) => qtyInfo(it, f, baking).text;
function unitText(u, n) {
  if (u && typeof u === 'object') return tr(u);
  const e = UNITS[u]; if (!e) return u || '';
  return (e[S.lang] || e.es)[n > 1 ? 1 : 0];
}

/* ---------- receta ---------- */
const tips = new Map();
let tipSeq = 0;
function tipFor(obj) { if (!obj || typeof obj !== 'object') return ''; const k = 't' + (++tipSeq); tips.set(k, obj); return ` data-tip="${k}"`; }
const ICON_FLAG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2 1 21h22L12 2zm1 15h-2v2h2v-2zm0-7h-2v5h2v-5z"/></svg>';
const ICON_PLAY = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>';
const ICON_TIMER = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/></svg>';
const fmtClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

function renderRecipe(id) {
  const r = findRecipe(id);
  if (!r) { renderLibrary(); return; }
  tips.clear();
  document.title = `${tr(r.title)} · ChefE`;
  const base = r.servings || 0;
  const sv = S.servings[r.id] ?? base;
  const f = base ? sv / base : 1;
  const done = S.done[r.id] ||= new Set();
  const used = S.used[r.id] ||= new Set();
  const cur = S.cur[r.id] ?? -1;
  const byId = {};
  (r.ingredients || []).forEach(g => (g.items || []).forEach(it => { if (it.id) byId[it.id] = it; }));
  const diff = { easy: ui('easy'), medium: ui('medium'), hard: ui('hard') }[r.difficulty];
  const t = r.time || {};
  const video = r.video?.url || (typeof r.video === 'string' ? r.video : '');
  const baking = isBaking(r);
  let anyAdj = false, anyHalf = false;

  const ingHtml = (r.ingredients || []).map((g, gi) => `
    ${g.group ? `<h3 class="grp"${tipFor(g.group)}>${esc(tr(g.group))}</h3>` : ''}
    <ul>${(g.items || []).map((it, ii) => {
      const key = `${gi}.${ii}`;
      const qi = qtyInfo(it, f, baking);
      anyAdj ||= qi.adj; anyHalf ||= qi.half && /egg|huevo|œuf|oeuf/i.test(JSON.stringify(it.name));
      return `<li class="it${used.has(key) ? ' done' : ''}" data-k="${key}" data-iid="${esc(it.id || '')}" tabindex="0"${tipFor(it.name)}>
        <span class="q">${qi.adj ? `<span class="adj" title="${esc(ui('adjMark'))}">≈</span>` : ''}${esc(qi.text)}</span><span class="n">${esc(tr(it.name))}${it.optional ? ` <span class="opt">(${esc(ui('optional'))})</span>` : ''}</span>
        ${it.note ? `<span class="note">${esc(tr(it.note))}</span>` : ''}</li>`;
    }).join('')}</ul>`).join('');

  const stepsHtml = (r.steps || []).map((s, i) => {
    const uses = (s.ingredients || []).map(k => byId[k]).filter(Boolean);
    return `<li class="step${s.critical ? ' crit' : ''}${i === cur ? ' cur' : ''}${done.has(i) ? ' done' : ''}" data-i="${i}">
      <div class="num">${i + 1}</div>
      <div class="body">
        ${s.critical ? `<div class="flag">${ICON_FLAG}${esc(ui('critical'))}</div>` : ''}
        ${s.title ? `<h3 style="font-size:20px;margin-bottom:4px">${esc(tr(s.title))}</h3>` : ''}
        <p>${esc(tr(s.text))}</p>
        ${uses.length ? `<div class="uses">${uses.map(it => `<span class="use" data-iid="${esc(it.id)}"${tipFor(it.name)}>${esc(qtyText(it, f, baking) ? qtyText(it, f, baking) + ' · ' : '')}${esc(tr(it.name))}</span>`).join('')}</div>` : ''}
        ${s.image ? `<figure><img class="pic" data-ref="${esc(s.image)}" data-rid="${esc(r.id)}" alt="${esc(tr(s.imageCaption) || ui('step') + ' ' + (i + 1))}" loading="lazy">${s.imageCaption ? `<figcaption>${esc(tr(s.imageCaption))}</figcaption>` : ''}</figure>` : ''}
        ${s.timer || (video && s.videoTime != null) ? `<div class="s-act">
          ${s.timer ? `<button class="mini" data-timer="${i}">${ICON_TIMER}${esc(fmtTime(s.timer))}</button>` : ''}
          ${video && s.videoTime != null ? `<button class="mini" data-vt="${Number(s.videoTime) || 0}" title="${esc(ui('jumpVideo'))}">${ICON_PLAY}${fmtClock(Number(s.videoTime) || 0)}</button>` : ''}
        </div>` : ''}
      </div></li>`;
  }).join('');

  const src = r.source || {};
  const mult = Math.abs(f * 2 - Math.round(f * 2)) < 0.001 ? fmtNum(f, 'x') : (Math.round(f * 10) / 10).toLocaleString(LOCALE[S.lang]);
  const stepper = base ? `<div class="steppers"><span class="stepper"><button data-sv="-1" aria-label="−">−</button><span>${esc(fmtNum(sv, 'x'))} ${esc(ui('servings'))}</span><button data-sv="1" aria-label="+">+</button></span>
    <span class="stepper"><button data-rx="-1" aria-label="−½">−</button><span>× ${esc(mult)} ${esc(ui(f > 1 ? 'recipes' : 'recipe'))}</span><button data-rx="1" aria-label="+½">+</button></span></div>` : '';
  $('#view').innerHTML = `
    <div class="rv">
    <div class="tabs"><a class="back" href="#" aria-label="${esc(ui('library'))}">←</a><button data-tab="ing" aria-pressed="${S.tab === 'ing'}">${esc(ui('ingredients'))}</button><button data-tab="steps" aria-pressed="${S.tab === 'steps'}">${esc(ui('steps'))}</button></div>
    <div class="layout" data-show="${S.tab}">
      <aside class="ing pane" aria-label="${esc(ui('ingredients'))}">
        <div class="ing-top"><h2>${esc(ui('ingredients'))}</h2>${stepper}</div>
        ${f !== 1 && (anyAdj || anyHalf) ? `<p class="scaled">${esc(ui('scaledNote'))}${anyHalf ? ' ' + esc(ui('halfEgg')) + '.' : ''}</p>` : ''}
        <p class="hint">${esc(ui('holdHint'))}</p>
        ${r.equipment ? `<p class="equip">${esc(tr(r.equipment))}</p>` : ''}
        ${ingHtml}
      </aside>
      <article class="steps pane">
        <div class="r-head">
          <a class="back" href="#">← ${esc(ui('library'))}</a>
          <h1${tipFor(r.title)}>${esc(tr(r.title))}</h1>
          ${r.summary ? `<p class="sum">${esc(tr(r.summary))}</p>` : ''}
          <div class="facts">
            ${t.prep ? `<span class="fact">${esc(ui('prep'))} <b>${esc(fmtTime(t.prep))}</b></span>` : ''}
            ${t.cook ? `<span class="fact">${esc(ui('cook'))} <b>${esc(fmtTime(t.cook))}</b></span>` : ''}
            ${t.total ? `<span class="fact">${esc(ui('total'))} <b>${esc(fmtTime(t.total))}</b></span>` : ''}
            ${diff ? `<span class="badge">${esc(diff)}</span>` : ''}
            ${video ? `<button class="btn red" id="watch">${ICON_PLAY}${esc(ui('watch'))}</button>` : ''}
            ${src.url ? `<a class="btn ghost" href="${esc(safeUrl(src.url))}" target="_blank" rel="noopener">${esc(ui('source'))}${src.author ? ': ' + esc(src.author) : ''}</a>` : ''}
            <a class="btn ghost" href="#edit/${encodeURIComponent(r.id)}">${esc(ui('edit'))}</a>
            ${r._src === 'local' ? `<button class="btn ghost" id="rm">${esc(ui('remove'))}</button>` : ''}
          </div>
        </div>
        <h2 style="margin-bottom:10px">${esc(ui('steps'))}</h2>
        <ol>${stepsHtml}</ol>
        ${r.notes ? `<div class="notes"><strong>${esc(ui('notes'))}</strong><p>${esc(tr(r.notes))}</p></div>` : ''}
        ${(r.tags || []).length ? `<div class="tagrow">${r.tags.map(x => `<span class="badge">${esc(tr(x))}</span>`).join('')}</div>` : ''}
      </article>
    </div></div>`;
  hydrateImages($('#view'));

  const view = $('#view');
  view.querySelector('.ing-top').addEventListener('click', e => {
    const b = e.target.closest('[data-sv],[data-rx]');
    if (!b) return;
    if (b.dataset.sv) {
      // ±1 porción; si venía de media receta con decimales, redondea primero.
      const d = Number(b.dataset.sv), w = Number.isInteger(sv) ? sv + d : (d > 0 ? Math.ceil(sv) : Math.floor(sv));
      S.servings[r.id] = Math.max(1, w);
    } else {
      // ±½ receta, alineado a medias recetas.
      const m = f * 2, d = Number(b.dataset.rx);
      const nm = Number.isInteger(Math.round(m * 1000) / 1000) ? m + d : (d > 0 ? Math.ceil(m) : Math.floor(m));
      S.servings[r.id] = base * Math.max(1, nm) / 2;
    }
    route(true);
  });
  $('#watch')?.addEventListener('click', () => openPip(video, tr(r.title), r.video?.start || 0));
  $('#rm')?.addEventListener('click', async () => { await recipesDb.del(r.id); await loadRecipes(); location.hash = ''; });
  view.querySelector('.tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    S.tab = b.dataset.tab; view.querySelector('.layout').dataset.show = S.tab;
    for (const x of view.querySelectorAll('.tabs button')) x.setAttribute('aria-pressed', String(x.dataset.tab === S.tab));
  });
  view.querySelector('.ing').addEventListener('click', e => {
    const li = e.target.closest('.it'); if (!li) return;
    const k = li.dataset.k;
    used.has(k) ? used.delete(k) : used.add(k);
    li.classList.toggle('done', used.has(k));
  });
  view.querySelector('.ing').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.it')) { e.preventDefault(); e.target.click(); } });
  view.querySelector('.steps ol').addEventListener('click', e => {
    const tb = e.target.closest('[data-timer]');
    if (tb) { const s = r.steps[+tb.dataset.timer]; startTimer(`${tr(r.title)} · ${ui('step')} ${+tb.dataset.timer + 1}`, s.timer * 60); return; }
    const vb = e.target.closest('[data-vt]');
    if (vb) { openPip(video, tr(r.title), +vb.dataset.vt); return; }
    const li = e.target.closest('.step'); if (!li) return;
    const i = +li.dataset.i;
    if (S.cur[r.id] === i) { done.add(i); S.cur[r.id] = i + 1 < r.steps.length ? i + 1 : -1; }
    else { S.cur[r.id] = i; }
    for (const x of view.querySelectorAll('.step')) {
      const xi = +x.dataset.i;
      x.classList.toggle('cur', xi === S.cur[r.id]);
      x.classList.toggle('done', done.has(xi));
    }
    lightUses(r, S.cur[r.id]);
  });
  lightUses(r, cur);
}
// Resalta en la columna los ingredientes que usa el paso actual.
function lightUses(r, i) {
  const ids = new Set(i >= 0 ? (r.steps[i]?.ingredients || []) : []);
  for (const li of document.querySelectorAll('.it')) li.classList.toggle('lit', ids.has(li.dataset.iid));
}
const safeUrl = u => /^https?:\/\//i.test(u) ? u : '#';

/* ---------- ventana con los otros idiomas ---------- */
const pop = $('#pop');
let pressTimer = null, pressStart = null, swallowClick = false, tipEl = null;
function showTip(el) {
  const o = tips.get(el.dataset.tip); if (!o) return;
  const rows = LANGS.filter(l => l !== S.lang && o[l]).map(l => `<div><span class="l">${l.toUpperCase()}</span><span>${esc(o[l])}</span></div>`);
  if (!rows.length) return;
  pop.innerHTML = rows.join('');
  pop.hidden = false; tipEl = el;
  const b = el.getBoundingClientRect(), p = pop.getBoundingClientRect();
  let top = b.top - p.height - 8;
  if (top < 66) top = b.bottom + 8;
  const left = Math.min(Math.max(8, b.left + 12), innerWidth - p.width - 8);
  pop.style.top = top + 'px'; pop.style.left = left + 'px';
}
function hideTip() { pop.hidden = true; tipEl = null; }
const hoverLike = e => e.pointerType === 'mouse' || (e.pointerType === 'pen' && e.buttons === 0);
document.addEventListener('pointerover', e => { if (!hoverLike(e)) return; const el = e.target.closest('[data-tip]'); if (el && el !== tipEl) showTip(el); });
document.addEventListener('pointerout', e => { if (!hoverLike(e)) return; const el = e.target.closest('[data-tip]'); if (el && !el.contains(e.relatedTarget)) hideTip(); });
document.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse') return;
  const el = e.target.closest('[data-tip]');
  if (tipEl && el !== tipEl) hideTip();
  if (!el) return;
  pressStart = [e.clientX, e.clientY];
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => { showTip(el); swallowClick = true; navigator.vibrate?.(12); }, 420);
});
document.addEventListener('pointermove', e => { if (pressStart && Math.hypot(e.clientX - pressStart[0], e.clientY - pressStart[1]) > 10) { clearTimeout(pressTimer); pressStart = null; } });
for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => { clearTimeout(pressTimer); pressStart = null; });
document.addEventListener('click', e => { if (swallowClick) { swallowClick = false; e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('contextmenu', e => { if (e.target.closest('[data-tip]')) e.preventDefault(); });
document.addEventListener('focusin', e => { const el = e.target.closest?.('[data-tip]'); if (el && el.matches(':focus-visible')) showTip(el); });
document.addEventListener('focusout', () => hideTip());
window.addEventListener('scroll', () => { if (tipEl) hideTip(); }, { passive: true, capture: true });

/* ---------- video en ventana flotante ---------- */
function embedFor(url, start = 0) {
  let u; try { u = new URL(url); } catch { return null; }
  const host = u.hostname.replace(/^(www|m)\./, '');
  const t = start || parseT(u.searchParams.get('t') || u.searchParams.get('start'));
  let m;
  if ((m = url.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/))) {
    return { src: `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1&playsinline=1&rel=0&modestbranding=1${t ? '&start=' + t : ''}`, tall: /shorts\//.test(url) };
  }
  if (host.endsWith('vimeo.com') && (m = u.pathname.match(/(\d{6,})/))) return { src: `https://player.vimeo.com/video/${m[1]}?autoplay=1${t ? '#t=' + t + 's' : ''}` };
  if ((m = url.match(/(?:dailymotion\.com\/video|dai\.ly)\/([a-z0-9]+)/i))) return { src: `https://www.dailymotion.com/embed/video/${m[1]}?autoplay=1${t ? '&start=' + t : ''}` };
  if (host.endsWith('tiktok.com') && (m = u.pathname.match(/video\/(\d+)/))) return { src: `https://www.tiktok.com/embed/v2/${m[1]}`, tall: true };
  if (host.endsWith('instagram.com') && (m = u.pathname.match(/\/(p|reel|tv)\/([\w-]+)/))) return { src: `https://www.instagram.com/${m[1]}/${m[2]}/embed`, tall: true };
  if (host.endsWith('facebook.com') || host === 'fb.watch') return { src: `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(url)}&show_text=false&autoplay=true` };
  if (/\.(mp4|webm|ogg|mov)(\?|$)/i.test(u.pathname)) return { video: url, t };
  return null;
}
function parseT(v) {
  if (!v) return 0;
  if (/^\d+$/.test(v)) return +v;
  const m = v.match(/(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
}
const pipEl = $('#pip'), pipBody = $('#pipBody');
function openPip(url, title, start = 0) {
  const e = embedFor(url, start);
  $('#pipTitle').textContent = title || ui('pip');
  $('#pipExt').href = safeUrl(url);
  pipBody.classList.toggle('tall', !!e?.tall);
  if (e?.src) pipBody.innerHTML = `<iframe src="${esc(e.src)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
  else if (e?.video) {
    pipBody.innerHTML = `<video src="${esc(e.video)}" controls autoplay playsinline></video>`;
    const v = pipBody.querySelector('video'); v.addEventListener('loadedmetadata', () => { if (e.t) v.currentTime = e.t; }, { once: true });
  } else pipBody.innerHTML = `<div class="nope">${esc(ui('unsupportedVideo'))}<br><a href="${esc(safeUrl(url))}" target="_blank" rel="noopener">${esc(url)}</a></div>`;
  pipEl.className = 'pip ' + prefs.get('pipSize', 'm');
  pipEl.hidden = false;
  placePip(prefs.get('pipPos', null));
}
function placePip(pos) {
  if (!pos) { pipEl.style.left = pipEl.style.top = ''; pipEl.style.right = '16px'; return; }
  const w = pipEl.offsetWidth, h = pipEl.offsetHeight;
  const x = Math.min(Math.max(0, pos.x * innerWidth), innerWidth - w);
  const y = Math.min(Math.max(60, pos.y * innerHeight), innerHeight - h);
  Object.assign(pipEl.style, { left: x + 'px', top: y + 'px', right: 'auto', bottom: 'auto' });
}
$('#pipClose').addEventListener('click', () => { pipBody.innerHTML = ''; pipEl.hidden = true; });
$('#pipSize').addEventListener('click', () => {
  const order = ['s', 'm', 'l'];
  const next = order[(order.indexOf(prefs.get('pipSize', 'm')) + 1) % 3];
  prefs.set('pipSize', next); pipEl.classList.remove('s', 'm', 'l'); pipEl.classList.add(next);
  placePip(prefs.get('pipPos', null));
});
{
  const bar = $('#pipBar'); let d = null;
  bar.addEventListener('pointerdown', e => {
    if (e.target.closest('.pip-btn')) return;
    const r = pipEl.getBoundingClientRect();
    d = { dx: e.clientX - r.left, dy: e.clientY - r.top }; bar.setPointerCapture(e.pointerId); pipEl.classList.add('drag');
  });
  bar.addEventListener('pointermove', e => {
    if (!d) return;
    const x = e.clientX - d.dx, y = e.clientY - d.dy;
    placePip({ x: x / innerWidth, y: y / innerHeight });
  });
  const end = () => {
    if (!d) return; d = null; pipEl.classList.remove('drag');
    const r = pipEl.getBoundingClientRect(); prefs.set('pipPos', { x: r.left / innerWidth, y: r.top / innerHeight });
  };
  bar.addEventListener('pointerup', end); bar.addEventListener('pointercancel', end);
  window.addEventListener('resize', () => { if (!pipEl.hidden) placePip(prefs.get('pipPos', null)); });
}

/* ---------- temporizadores ---------- */
let audio = null;
function startTimer(label, secs) {
  try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch {}
  S.timers.push({ id: Date.now() + Math.random(), label, end: Date.now() + secs * 1000, rang: false });
  drawTimers();
}
function beep() {
  if (!audio) return;
  const t0 = audio.currentTime;
  for (let i = 0; i < 3; i++) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 880; o.connect(g); g.connect(audio.destination);
    g.gain.setValueAtTime(0.0001, t0 + i * 0.4); g.gain.exponentialRampToValueAtTime(0.4, t0 + i * 0.4 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.4 + 0.3);
    o.start(t0 + i * 0.4); o.stop(t0 + i * 0.4 + 0.32);
  }
}
function drawTimers() {
  const now = Date.now();
  $('#timers').innerHTML = S.timers.map(t => {
    const left = Math.max(0, Math.ceil((t.end - now) / 1000));
    return `<div class="tm${left === 0 ? ' ring' : ''}"><span>${left === 0 ? esc(ui('timerDone')) : fmtClock(left)}</span><span style="font-weight:500;font-size:13px;max-width:30vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(t.label)}</span><button data-tid="${t.id}" aria-label="${esc(ui('close'))}">×</button></div>`;
  }).join('');
}
setInterval(() => {
  if (!S.timers.length) return;
  for (const t of S.timers) if (!t.rang && Date.now() >= t.end) { t.rang = true; beep(); navigator.vibrate?.([300, 150, 300, 150, 300]); }
  drawTimers();
}, 1000);
$('#timers').addEventListener('click', e => {
  const b = e.target.closest('[data-tid]'); if (!b) return;
  S.timers = S.timers.filter(t => String(t.id) !== b.dataset.tid); drawTimers();
});

/* ---------- pantalla encendida ---------- */
let wakeLock = null;
// Botón de la barra superior: mientras está activo, la pantalla no se apaga (en cualquier vista).
async function requestWake() {
  if (!('wakeLock' in navigator)) return false;
  try { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); return true; }
  catch { return false; }
}
function releaseWake() { try { wakeLock?.release(); } catch {} wakeLock = null; }
function drawWake() {
  const b = $('#wakeBtn');
  b.setAttribute('aria-pressed', String(S.wake));
  b.title = ui('wakeBtn'); b.setAttribute('aria-label', ui('wakeBtn'));
  b.querySelector('.lbl').textContent = ui('wakeShort');
}
async function setWake(on, quiet) {
  S.wake = on; prefs.set('wake', on); drawWake();
  if (on) {
    const ok = await requestWake();
    if (!quiet) toast(ok ? ui('wakeOn') : ui('wakeNo'));
    if (!ok && !quiet) { S.wake = false; prefs.set('wake', false); drawWake(); }
  } else { releaseWake(); if (!quiet) toast(ui('wakeOff')); }
}
$('#wakeBtn').addEventListener('click', () => setWake(!S.wake));
drawWake();
if (S.wake) requestWake();
// El sistema suelta el bloqueo al cambiar de app; se vuelve a pedir al regresar.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.wake && !wakeLock) requestWake();
});

/* ---------- sincronización ---------- */
function imageRefs(r) { return [r.cover, ...(r.steps || []).map(s => s.image)].filter(x => x && !/^(https?:|data:)/i.test(x)); }
async function sync(interactive = true) {
  if (S.syncing) return;
  if (!S.clientId) { toast(ui('errClientId')); location.hash = 'settings'; return; }
  S.syncing = true; markSync();
  try {
    if (!drive.tokenValid() || (interactive && drive.needsReauth())) await drive.signIn(S.clientId, interactive);
    let { recipes: files, images } = await drive.scan();
    // Sube las recetas importadas en este dispositivo que aún no están en Drive.
    if (drive.canWrite()) for (const r of await recipesDb.all()) if (r._src === 'local' && r._pending) await uploadLocal(r).catch(e => console.warn('ChefE: no se pudo subir', r.id, e));
    if (uploadedNow) { ({ recipes: files, images } = await drive.scan()); uploadedNow = 0; }
    S.images = images; await meta.set('images', images);
    // Índice archivo de Drive -> id de receta. Si dos archivos tienen la misma receta (p. ej. una edición
    // que no pudo reemplazar el original), se muestra la más reciente.
    const index = (await meta.get('driveIndex').catch(() => null)) || {};
    const dbAll = await recipesDb.all();
    const byId = new Map(dbAll.map(r => [r.id, r]));
    const fresh = new Map();
    for (const f of files) {
      if (index[f.id]?.modified === f.modifiedTime) continue;
      const old = dbAll.find(r => r._src === 'drive' && r._fileId === f.id && r._modified === f.modifiedTime);
      if (old) { index[f.id] = { modified: f.modifiedTime, id: old.id }; continue; }
      try {
        const r = JSON.parse(await (await drive.download(f.id)).text());
        if (!r.title || !Array.isArray(r.steps)) throw new Error('invalid');
        r.id = String(r.id || f.name.replace(/\.json$/i, ''));
        Object.assign(r, { _src: 'drive', _fileId: f.id, _modified: f.modifiedTime, _path: f.path });
        fresh.set(f.id, r); index[f.id] = { modified: f.modifiedTime, id: r.id };
      } catch (e) { index[f.id] = { modified: f.modifiedTime, bad: true }; console.warn('ChefE: receta no válida', f.path, e); }
    }
    const seen = new Set(files.map(f => f.id));
    for (const k of Object.keys(index)) if (!seen.has(k)) delete index[k];
    const bad = files.filter(f => index[f.id]?.bad).length;
    const win = new Map();
    for (const f of files) {
      const ix = index[f.id]; if (!ix || ix.bad) continue;
      const w = win.get(ix.id); if (!w || f.modifiedTime > w.modifiedTime) win.set(ix.id, f);
    }
    for (const [rid, f] of win) {
      const cur = byId.get(rid);
      if (cur?._src === 'local') continue; // edición hecha en este dispositivo que aún no se subió
      if (cur?._fileId === f.id && cur._modified === f.modifiedTime) continue;
      let r = fresh.get(f.id);
      if (!r) {
        try { r = JSON.parse(await (await drive.download(f.id)).text()); r.id = rid; Object.assign(r, { _src: 'drive', _fileId: f.id, _modified: f.modifiedTime, _path: f.path }); }
        catch { continue; }
      }
      await recipesDb.put(r);
    }
    for (const r of dbAll) if (r._src === 'drive' && !win.has(r.id)) await recipesDb.del(r.id);
    await meta.set('driveIndex', index);
    // Descarga las imágenes para tenerlas sin conexión.
    for (const r of await recipesDb.all()) {
      if (r._src !== 'drive') continue;
      for (const ref of imageRefs(r)) {
        const id = images[ref] || images['imagenes/' + ref];
        if (id && !(await cachedImage(id))) { try { await storeImage(id, await drive.download(id)); } catch {} }
      }
    }
    await meta.set('lastSync', Date.now());
    await loadRecipes();
    toast(`${ui('synced')} · ${S.recipes.filter(r => r._src === 'drive').length} ${ui('recipes')}${bad ? ` · ${bad} ⚠` : ''}`);
    route(true);
  } catch (e) {
    const m = e.message;
    toast(m === 'nofolder' ? ui('errNoFolder') : m === 'clientId' ? ui('errClientId') : !navigator.onLine ? ui('offline') : ui('errAuth') + ` (${m})`);
  } finally { S.syncing = false; markSync(); }
}
let uploadedNow = 0;
function cleanRecipe(r) { const o = {}; for (const [k, v] of Object.entries(r)) if (!k.startsWith('_')) o[k] = v; return o; }
async function uploadLocal(r) {
  const text = JSON.stringify(cleanRecipe(r), null, 2);
  let f = null;
  // Receta editada que ya estaba en Drive: se reemplaza el mismo archivo. Si Google no lo permite
  // (archivo creado fuera de ChefE), se sube una copia nueva y, al sincronizar, gana la más reciente.
  if (r._fileId) {
    try { f = { ...(await drive.updateRecipe(r._fileId, text)), path: r._path }; }
    catch (e) { if (e.status !== 403 && e.status !== 404) throw e; }
  }
  f ||= await drive.uploadRecipe(`${r.id}.json`, text);
  Object.assign(r, { _src: 'drive', _fileId: f.id, _modified: f.modifiedTime, _path: f.path });
  delete r._pending;
  await recipesDb.put(r); uploadedNow++;
  return r;
}
// Guarda una receta importada (archivo o texto pegado) y la sube a Drive si se puede.
async function saveImported(r) {
  if (!r || typeof r !== 'object' || !r.title || !Array.isArray(r.steps) || !r.steps.length) throw new Error('invalid');
  r.schema ||= 'chefe/1';
  r.ingredients ||= [];
  const baseId = slug(r.id || tr(r.title, 'es'));
  const taken = new Set(S.recipes.filter(x => x._src !== 'local').map(x => x.id));
  let id = baseId;
  for (let n = 2; taken.has(id); n++) id = `${baseId}-${n}`;
  r.id = id; r.created ||= new Date().toISOString().slice(0, 10);
  r._src = 'local'; r._pending = prefs.get('driveLinked', false);
  await recipesDb.put(r);
  let up = false;
  if (r._pending && navigator.onLine) {
    try {
      if (!drive.canWrite()) await drive.signIn(S.clientId, true);
      await uploadLocal(r); up = true;
    } catch (e) { console.warn('ChefE: subida pendiente', e); }
  }
  await loadRecipes();
  return { r, up };
}
// Guarda una receta escrita o editada en el editor y la sube a Drive si está conectado.
async function saveEdited(r, isNew, orig) {
  if (isNew || !r.id) {
    const baseId = slug(r.id || tr(r.title, 'es') || tr(r.title));
    const taken = new Set(S.recipes.map(x => x.id));
    let id = baseId; for (let n = 2; taken.has(id); n++) id = `${baseId}-${n}`;
    r.id = id; r.created ||= new Date().toISOString().slice(0, 10);
  }
  if (orig?._src === 'drive' || orig?._fileId) Object.assign(r, { _fileId: orig._fileId, _path: orig._path });
  r._src = 'local'; r._pending = prefs.get('driveLinked', false);
  await recipesDb.put(r);
  let up = false;
  if (r._pending && navigator.onLine) {
    try {
      if (!drive.canWrite()) await drive.signIn(S.clientId, true);
      await uploadLocal(r); up = true;
    } catch (e) { console.warn('ChefE: subida pendiente', e); }
  }
  await loadRecipes();
  return { r, up };
}
function markSync() {
  const b = $('#syncBtn');
  b.classList.toggle('spin', S.syncing);
  b.classList.toggle('attn', !S.syncing && prefs.get('driveLinked', false) && !drive.tokenValid());
  b.title = S.syncing ? ui('syncing') : ui('sync');
}
$('#syncBtn').addEventListener('click', () => sync(true));

/* ---------- ajustes ---------- */
async function renderSettings() {
  document.title = `${ui('settings')} · ChefE`;
  const last = await meta.get('lastSync').catch(() => null);
  const linked = prefs.get('driveLinked', false);
  const themes = [['auto', 'themeAuto'], ['light', 'themeLight'], ['dark', 'themeDark'], ['eink', 'themeEink'], ['einkbw', 'themeEinkBw']];
  const scales = [[0.9, 'A−'], [1, 'A'], [1.15, 'A+'], [1.3, 'A++']];
  $('#view').innerHTML = `<div class="wrap set">
    <a class="back" href="#">← ${esc(ui('library'))}</a>
    <h1>${esc(ui('settings'))}</h1>
    <section><h2>${esc(ui('theme'))}</h2><div class="seg" id="themes">${themes.map(([v, k]) => `<button class="chip" data-theme-v="${v}" aria-pressed="${S.theme === v}">${esc(ui(k))}</button>`).join('')}</div>
      <h2 style="margin-top:18px">${esc(ui('textSize'))}</h2><div class="seg" id="scales">${scales.map(([v, l]) => `<button class="chip" data-scale="${v}" aria-pressed="${S.scale === v}">${l}</button>`).join('')}</div>
      <label class="check" style="margin-top:12px"><input type="checkbox" id="wake" ${S.wake ? 'checked' : ''}>${esc(ui('wake'))}</label>
      <label class="check"><input type="checkbox" id="sample" ${S.showSample ? 'checked' : ''}>${esc(ui('showSample'))}</label></section>
    <section><h2>${esc(ui('drive'))}</h2>
      <p class="status">${linked ? `<b>${esc(ui('connected'))}</b>` : esc(ui('notConnected'))} · ${esc(ui('lastSync'))}: ${last ? esc(new Date(last).toLocaleString(LOCALE[S.lang])) : esc(ui('never'))}</p>
      <p class="help">${esc(ui('folderHelp'))}</p>
      ${drive.needsReauth() ? `<p class="scaled">${esc(ui('reauth'))}</p>` : ''}
      <label for="cid" style="margin-top:14px">${esc(ui('clientId'))}</label>
      <input type="text" id="cid" value="${esc(S.clientId)}" placeholder="123456789-abc.apps.googleusercontent.com" autocomplete="off" spellcheck="false">
      <p class="help">${esc(ui('clientIdHelp'))}</p>
      <div class="row"><button class="btn red" id="connect">${esc(drive.needsReauth() ? ui('reconnect') : linked ? ui('sync') : ui('connect'))}</button>${linked ? `<button class="btn ghost" id="disc">${esc(ui('disconnect'))}</button>` : ''}</div></section>
    <section><h2>${esc(ui('addRecipe'))}</h2><div class="row"><a class="btn red" href="#add">${esc(ui('aiTitle'))}</a><button class="btn ghost" id="imp">${esc(ui('import'))}</button></div></section>
    <section class="links"><a href="https://github.com/jmeterovic-bit/ChefE/blob/main/docs/CONFIGURAR-GOOGLE-DRIVE.md" target="_blank" rel="noopener">${esc(ui('guide'))}</a><a href="https://github.com/jmeterovic-bit/ChefE/blob/main/docs/FORMATO-RECETAS.md" target="_blank" rel="noopener">${esc(ui('format'))}</a>
      <p class="help">ChefE ${VERSION}</p></section></div>`;
  const v = $('#view');
  $('#themes', v).addEventListener('click', e => { const b = e.target.closest('[data-theme-v]'); if (!b) return; S.theme = b.dataset.themeV; prefs.set('theme', S.theme); applyLook(); renderSettings(); });
  $('#scales', v).addEventListener('click', e => { const b = e.target.closest('[data-scale]'); if (!b) return; S.scale = +b.dataset.scale; prefs.set('scale', S.scale); applyLook(); renderSettings(); });
  $('#wake', v).addEventListener('change', e => setWake(e.target.checked, true));
  $('#sample', v).addEventListener('change', async e => { S.showSample = e.target.checked; prefs.set('showSample', S.showSample); await loadRecipes(); });
  $('#cid', v).addEventListener('change', e => { S.clientId = e.target.value.trim(); prefs.set('clientId', S.clientId); });
  $('#connect', v).addEventListener('click', async () => { S.clientId = $('#cid').value.trim(); prefs.set('clientId', S.clientId); await sync(true); });
  $('#disc', v)?.addEventListener('click', () => { drive.signOut(); markSync(); renderSettings(); });
  $('#imp', v).addEventListener('click', () => $('#fileIn').click());
}
/* ---------- agregar receta: a mano, con otra IA o importando ---------- */
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch {} ta.remove();
  }
}
function renderAdd() {
  document.title = `${ui('addRecipe')} · ChefE`;
  $('#view').innerHTML = `<div class="wrap set add-view">
    <a class="back" href="#">← ${esc(ui('library'))}</a>
    <h1>${esc(ui('addRecipe'))}</h1>
    ${drive.needsReauth() ? `<p class="scaled">${esc(ui('reauth'))}</p>` : ''}
    <section><h2>${esc(ui('manualTitle'))}</h2>
      <p class="help big">${esc(ui('manualHelp'))}</p>
      <div class="row"><a class="btn red" href="#new">${esc(ui('manualBtn'))}</a></div></section>
    <section><h2>${esc(ui('aiTitle'))}</h2>
      <p class="help big">${esc(ui('aiHelp'))}</p>
      <div class="row"><button class="btn red" id="copyAi">${esc(ui('copyPrompt'))}</button><button class="btn ghost" id="showAi" aria-expanded="false">${esc(ui('showPrompt'))}</button></div>
      <pre class="prompt" id="promptBox" hidden>${esc(AI_PROMPT)}</pre>
      <label for="paste" style="margin-top:22px">${esc(ui('pasteHere'))}</label>
      <textarea id="paste" rows="10" spellcheck="false" placeholder="{ &quot;schema&quot;: &quot;chefe/1&quot;, … }"></textarea>
      <div class="row"><button class="btn" id="doImport">${esc(ui('importPaste'))}</button><button class="btn ghost" id="reviewImport">${esc(ui('reviewImport'))}</button></div></section>
    <section><h2>${esc(ui('import'))}</h2>
      <p class="help big">${esc(ui('fileHelp'))}</p>
      <div class="row"><button class="btn ghost" id="imp2">${esc(ui('fileBtn'))}</button></div></section>
  </div>`;
  $('#copyAi').addEventListener('click', async () => { await copyText(AI_PROMPT); toast(ui('copied')); });
  $('#showAi').addEventListener('click', e => { const box = $('#promptBox'); box.hidden = !box.hidden; e.currentTarget.setAttribute('aria-expanded', String(!box.hidden)); });
  $('#imp2').addEventListener('click', () => $('#fileIn').click());
  $('#doImport').addEventListener('click', async () => {
    let r;
    try { r = parseRecipeText($('#paste').value); } catch { toast(ui('errJson')); return; }
    try {
      const { r: saved, up } = await saveImported(r);
      toast(up ? ui('savedDrive') : prefs.get('driveLinked', false) ? ui('savedLocal') : ui('imported'));
      location.hash = 'r/' + encodeURIComponent(saved.id);
    } catch { toast(ui('errJson')); }
  });
  // Revisar en el editor antes de guardar.
  $('#reviewImport').addEventListener('click', () => {
    let r;
    try { r = parseRecipeText($('#paste').value); } catch { toast(ui('errJson')); return; }
    if (!r?.title) { toast(ui('errJson')); return; }
    delete r.id; pendingDraft = r; location.hash = 'new';
  });
}
let pendingDraft = null;
function renderEditor(id) {
  const orig = id ? findRecipe(id) : null;
  if (id && !orig) { location.hash = ''; return; }
  const draft = !id && pendingDraft; pendingDraft = null;
  document.title = `${ui(id ? 'edit' : 'addRecipe')} · ChefE`;
  editor = openEditor($('#view'), orig || draft || null, {
    lang: S.lang, toast, copy: copyText, isNew: !orig,
    cancel: () => { editor?.close(); editor = null; location.hash = id ? 'r/' + encodeURIComponent(id) : 'add'; },
    async save(r, isNew) {
      if (!isNew && orig) r.id = orig.id;
      const { r: saved, up } = await saveEdited(r, isNew || !orig, orig);
      editor?.close(); editor = null;
      toast(up ? ui('savedDrive') : prefs.get('driveLinked', false) ? ui('savedLocal') : ui('edSaved'));
      location.hash = 'r/' + encodeURIComponent(saved.id);
    },
  });
}
$('#fileIn').addEventListener('change', async e => {
  let n = 0;
  for (const file of e.target.files) {
    try {
      const r = parseRecipeText(await file.text());
      r.id ||= file.name.replace(/\.json$/i, '');
      await saveImported(r); n++;
    } catch {}
  }
  e.target.value = '';
  await loadRecipes();
  toast(`${ui('imported')}: ${n}`);
});

/* ---------- varios ---------- */
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3500);
}
let installEvt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('#installBtn').hidden = false; });
$('#installBtn').addEventListener('click', async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#installBtn').hidden = true; });
window.addEventListener('online', markSync);
