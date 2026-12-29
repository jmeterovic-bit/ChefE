// Editor de recetas: editar una receta existente o escribir una nueva a mano.
// Trabaja sobre una copia; los textos se escriben en el idioma elegido arriba del editor (FR/ES/EN)
// y los que falten en otro idioma se pueden completar a mano o pidiéndoselo a otra IA.
import { UI, UNITS, LANGS } from './i18n.js';
import { AI_PROMPT, editPrompt, parseRecipeText } from './aiprompt.js';

const UNIT_CODES = Object.keys(UNITS);
const SCALES = ['linear', 'whole', 'leavening', 'seasoning', 'fixed'];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const isTmp = id => /^n\d+$/.test(id || '');
const idSlug = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30);

// Texto de un campo trilingüe en el idioma de edición.
const tv = (o, l) => (o && typeof o === 'object' ? o[l] : typeof o === 'string' ? o : '') || '';
// Otra traducción disponible, para mostrarla como pista cuando falta en este idioma.
const other = (o, l) => o && typeof o === 'object' ? (LANGS.filter(x => x !== l).map(x => o[x]).find(Boolean) || '') : '';

export function parseQty(s) {
  s = String(s ?? '').trim().replace(/,/g, '.');
  if (!s) return undefined;
  const vulgar = { '½': '.5', '¼': '.25', '¾': '.75', '⅓': '.333', '⅔': '.667', '⅛': '.125' };
  s = s.replace(/(\d)?\s*([½¼¾⅓⅔⅛])/g, (m, d, f) => (d || '0') + vulgar[f]);
  const one = t => {
    t = t.trim();
    let m = t.match(/^(\d+)\s+(\d+)\/(\d+)$/); if (m) return +m[1] + m[2] / m[3];
    m = t.match(/^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/); if (m) return m[1] / m[2];
    const n = Number(t); return Number.isFinite(n) && n > 0 ? n : NaN;
  };
  const parts = s.split(/\s*(?:–|—|-|\ba\b|\bà\b|\bto\b)\s*/).filter(Boolean);
  const vals = parts.map(one);
  if (vals.some(Number.isNaN)) return NaN;
  const r = vals.map(v => Math.round(v * 1000) / 1000);
  return r.length === 1 ? r[0] : r.length === 2 ? (r[0] === r[1] ? r[0] : r) : NaN;
}
const qtyStr = q => q == null ? '' : Array.isArray(q) ? q.join('-') : String(q);
const secStr = s => s == null ? '' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
function parseSec(s) {
  s = String(s ?? '').trim(); if (!s) return undefined;
  const m = s.match(/^(?:(\d+):)?(\d+):(\d{1,2})$/);
  if (m) return (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3];
  const n = Number(s); return Number.isFinite(n) && n >= 0 ? n : NaN;
}

function blank() {
  return {
    schema: 'chefe/1', title: {}, summary: {}, servings: 4, time: {},
    ingredients: [{ items: [{ id: 'n1', name: {} }, { id: 'n2', name: {} }] }],
    steps: [{ text: {}, ingredients: [] }, { text: {}, ingredients: [] }],
  };
}

// ctx: { lang, ui, toast, copy(text), save(recipe, isNew) -> Promise, cancel() }
export function openEditor(root, source, ctx) {
  const isNew = ctx.isNew ?? !source;
  const E = source ? clone(Object.fromEntries(Object.entries(source).filter(([k]) => !k.startsWith('_')))) : blank();
  E.ingredients ||= []; E.steps ||= []; E.time ||= {};
  let seq = 0;
  for (const g of E.ingredients) for (const it of (g.items ||= [])) { if (!it.id) it.id = 'n' + (++seq); else seq = Math.max(seq, +(it.id.match(/^n(\d+)$/)?.[1] || 0)); }
  const nextId = () => 'n' + (++seq);
  let L = ctx.lang, dirty = false;
  const ui = k => UI[ctx.lang][k] ?? UI.es[k] ?? k;
  const unitLabel = (u, l) => (UNITS[u][l] || UNITS[u].es)[0];

  // ----- lectura / escritura por ruta "ingredients.0.items.1.name" -----
  const path = p => p.split('.').map(x => /^\d+$/.test(x) ? +x : x);
  function getP(p) { return path(p).reduce((o, k) => o?.[k], E); }
  function setP(p, v) {
    const ks = path(p); let o = E;
    for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]] ??= (typeof ks[i + 1] === 'number' ? [] : {});
    const k = ks[ks.length - 1];
    if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete o[k]; else o[k] = v;
  }
  function setText(p, v) {
    let o = getP(p);
    if (!o || typeof o !== 'object') { o = typeof o === 'string' && o ? { [L === 'es' ? 'fr' : 'es']: o } : {}; setP(p, o); }
    if (v.trim()) o[L] = v; else delete o[L];
  }

  // ----- pequeñas piezas de formulario -----
  const txt = (p, label, { area = false, rows = 3, ph = '' } = {}) => {
    const o = getP(p), v = tv(o, L), hint = v ? '' : other(o, L);
    const attrs = `data-t="${p}" placeholder="${esc(hint ? '↺ ' + hint : ph)}"`;
    return `<label class="f">${label ? `<span>${esc(label)}${hint ? ` <em class="miss">${esc(ui('edMissing'))}</em>` : ''}</span>` : ''}${area
      ? `<textarea ${attrs} rows="${rows}">${esc(v)}</textarea>` : `<input type="text" ${attrs} value="${esc(v)}">`}</label>`;
  };
  const num = (p, label, extra = '') => `<label class="f sm"><span>${esc(label)}</span><input type="text" inputmode="decimal" data-n="${p}" value="${esc(getP(p) ?? '')}" ${extra}></label>`;
  const btn = (act, label, cls = 'mini') => `<button type="button" class="${cls}" data-act="${act}">${label}</button>`;

  function unitSelect(it, p) {
    const u = it.unit;
    const custom = u && typeof u === 'object';
    return `<select data-unit="${p}" aria-label="${esc(ui('edUnit'))}">
      <option value=""${!u ? ' selected' : ''}>${esc(ui('edNoUnit'))}</option>
      ${UNIT_CODES.map(c => `<option value="${c}"${u === c ? ' selected' : ''}>${esc(unitLabel(c, L))}</option>`).join('')}
      ${custom ? `<option value="__custom" selected>${esc(tv(u, L) || other(u, L))}</option>` : ''}
    </select>`;
  }

  function ingRow(it, gi, ii) {
    const p = `ingredients.${gi}.items.${ii}`;
    return `<div class="ed-ing" data-p="${p}">
      <input type="text" class="qty" inputmode="decimal" data-q="${p}" value="${esc(qtyStr(it.qty))}" placeholder="${esc(ui('edQty'))}" aria-label="${esc(ui('edQty'))}">
      ${unitSelect(it, p)}
      <input type="text" class="nm" data-t="${p}.name" value="${esc(tv(it.name, L))}" placeholder="${esc(other(it.name, L) ? '↺ ' + other(it.name, L) : ui('edIngName'))}" aria-label="${esc(ui('edIngName'))}">
      <div class="ed-tools">${btn(`up:${p}`, '↑')}${btn(`down:${p}`, '↓')}${btn(`more:${p}`, '⋯')}${btn(`del:${p}`, '×')}</div>
      <div class="ed-more" ${it._open ? '' : 'hidden'}>
        <input type="text" data-t="${p}.note" value="${esc(tv(it.note, L))}" placeholder="${esc(other(it.note, L) ? '↺ ' + other(it.note, L) : ui('edNote'))}" aria-label="${esc(ui('edNote'))}">
        <label class="check"><input type="checkbox" data-b="${p}.optional" ${it.optional ? 'checked' : ''}>${esc(ui('optional'))}</label>
        <select data-s="${p}.scale" aria-label="${esc(ui('edScale'))}"><option value="">${esc(ui('edScaleAuto'))}</option>${SCALES.map(s => `<option value="${s}"${it.scale === s ? ' selected' : ''}>${esc(ui('edScale_' + s))}</option>`).join('')}</select>
      </div>
    </div>`;
  }

  function stepRow(s, i) {
    const p = `steps.${i}`;
    const used = new Set(s.ingredients || []);
    const all = E.ingredients.flatMap(g => g.items);
    return `<li class="ed-step" data-p="${p}">
      <div class="ed-step-h"><b>${esc(ui('step'))} ${i + 1}</b><div class="ed-tools">${btn(`up:${p}`, '↑')}${btn(`down:${p}`, '↓')}${btn(`del:${p}`, '×')}</div></div>
      ${txt(p + '.text', '', { area: true, rows: 3, ph: ui('edStepText') })}
      ${all.length ? `<div class="ed-uses" role="group" aria-label="${esc(ui('edUses'))}"><span>${esc(ui('edUses'))}</span>${all.map(it => `<button type="button" class="chip" data-use="${p}|${esc(it.id)}" aria-pressed="${used.has(it.id)}">${esc(tv(it.name, L) || other(it.name, L) || '…')}</button>`).join('')}</div>` : ''}
      <div class="ed-step-opts">
        <label class="check"><input type="checkbox" data-b="${p}.critical" ${s.critical ? 'checked' : ''}>${esc(ui('critical'))}</label>
        ${num(p + '.timer', ui('edTimer'))}
        <label class="f sm"><span>${esc(ui('edVideoTime'))}</span><input type="text" data-sec="${p}.videoTime" value="${esc(secStr(s.videoTime))}" placeholder="0:00"></label>
        <label class="f grow"><span>${esc(ui('edImage'))}</span><input type="text" data-v="${p}.image" value="${esc(s.image || '')}" placeholder="https://… / receta/paso.jpg"></label>
      </div>
    </li>`;
  }

  function missingIn(l) {
    let n = 0;
    const chk = o => { if (o && typeof o === 'object' && Object.keys(o).length && !o[l]) n++; };
    [E.title, E.summary, E.equipment, E.notes, ...(E.tags || [])].forEach(chk);
    for (const g of E.ingredients) { chk(g.group); for (const it of g.items) { chk(it.name); chk(it.note); } }
    for (const s of E.steps) { chk(s.text); chk(s.title); chk(s.imageCaption); }
    return n;
  }

  function draw() {
    const scroll = window.scrollY;
    const tagsStr = (E.tags || []).map(t => typeof t === 'object' ? (t[L] || '') : t).join(', ');
    const tagsHint = (E.tags || []).some(t => typeof t === 'object' && !t[L]) ? (E.tags || []).map(t => other(t, L) || tv(t, L)).join(', ') : '';
    root.innerHTML = `<div class="wrap set ed">
      <a class="back" href="#" data-act="cancel">← ${esc(ui('edCancel'))}</a>
      <h1>${esc(ui(isNew ? 'edNewTitle' : 'edEditTitle'))}</h1>
      <div class="ed-lang"><span>${esc(ui('edWriteIn'))}</span>${LANGS.map(l => { const m = missingIn(l); return `<button type="button" class="chip" data-el="${l}" aria-pressed="${l === L}">${l.toUpperCase()}${m ? ` <span class="dot" title="${esc(ui('edMissingN'))}">${m}</span>` : ''}</button>`; }).join('')}</div>
      <p class="help">${esc(ui('edLangHelp'))}</p>

      <section>${txt('title', ui('edTitle'))}${txt('summary', ui('edSummary'), { area: true, rows: 2 })}
        <div class="ed-grid">
          ${num('servings', ui('servings'))}${num('time.prep', ui('prep') + ' (' + ui('min') + ')')}${num('time.cook', ui('cook') + ' (' + ui('min') + ')')}${num('time.rest', ui('edRest') + ' (' + ui('min') + ')')}${num('time.total', ui('total') + ' (' + ui('min') + ')')}
          <label class="f sm"><span>${esc(ui('edDifficulty'))}</span><select data-s="difficulty"><option value="">—</option>${['easy', 'medium', 'hard'].map(d => `<option value="${d}"${E.difficulty === d ? ' selected' : ''}>${esc(ui(d))}</option>`).join('')}</select></label>
        </div>
        <label class="f"><span>${esc(ui('tags'))} <small>(${esc(ui('edComma'))})</small></span><input type="text" data-tags value="${esc(tagsStr)}" placeholder="${esc(tagsHint ? '↺ ' + tagsHint : ui('edTagsPh'))}"></label>
      </section>

      <section><h2>${esc(ui('ingredients'))}</h2>
        ${E.ingredients.map((g, gi) => `<div class="ed-group">
          ${E.ingredients.length > 1 || g.group ? `<div class="ed-group-h">${txt(`ingredients.${gi}.group`, ui('edGroup'))}${btn(`delgroup:${gi}`, '×')}</div>` : ''}
          ${g.items.map((it, ii) => ingRow(it, gi, ii)).join('')}
          <div class="row">${btn(`additem:${gi}`, '+ ' + esc(ui('edAddIng')), 'btn ghost')}</div>
        </div>`).join('')}
        <div class="row">${btn('addgroup', '+ ' + esc(ui('edAddGroup')), 'mini')}</div>
        ${txt('equipment', ui('edEquipment'))}
      </section>

      <section><h2>${esc(ui('steps'))}</h2>
        <ol class="ed-steps">${E.steps.map(stepRow).join('')}</ol>
        <div class="row">${btn('addstep', '+ ' + esc(ui('edAddStep')), 'btn ghost')}</div>
      </section>

      <section><h2>${esc(ui('notes'))}</h2>${txt('notes', '', { area: true, rows: 3 })}</section>

      <section><h2>${esc(ui('edMore'))}</h2>
        <label class="f"><span>${esc(ui('edCover'))}</span><input type="text" data-v="cover" value="${esc(E.cover || '')}" placeholder="https://…"></label>
        <label class="f"><span>${esc(ui('edVideo'))}</span><input type="text" data-v="video.url" value="${esc(E.video?.url || '')}" placeholder="https://youtube.com/…"></label>
        <div class="ed-grid">
          <label class="f grow"><span>${esc(ui('edSourceUrl'))}</span><input type="text" data-v="source.url" value="${esc(E.source?.url || '')}" placeholder="https://…"></label>
          <label class="f grow"><span>${esc(ui('edSourceAuthor'))}</span><input type="text" data-v="source.author" value="${esc(E.source?.author || '')}"></label>
        </div>
      </section>

      <section><h2>${esc(ui('edAi'))}</h2>
        <p class="help">${esc(ui('edAiHelp'))}</p>
        <div class="row">${btn('copyedit', esc(ui('edCopyAi')), 'btn ghost')}${btn('copyjson', esc(ui('edCopyJson')), 'btn ghost')}</div>
        <details class="ed-json"${E._jsonOpen ? ' open' : ''}><summary>${esc(ui('edJson'))}</summary>
          <p class="help">${esc(ui('edJsonHelp'))}</p>
          <textarea id="edJson" rows="10" spellcheck="false" placeholder="{ &quot;schema&quot;: &quot;chefe/1&quot;, … }"></textarea>
          <div class="row">${btn('applyjson', esc(ui('edApplyJson')), 'btn')}</div>
        </details>
      </section>

      <div class="ed-bar"><button type="button" class="btn ghost" data-act="cancel">${esc(ui('edCancel'))}</button><button type="button" class="btn red" data-act="save">${esc(ui('edSave'))}</button></div>
    </div>`;
    window.scrollTo(0, scroll);
  }

  // ----- limpieza antes de guardar -----
  function prune(o) {
    if (o && typeof o === 'object' && !Array.isArray(o)) for (const l of Object.keys(o)) if (typeof o[l] === 'string') { o[l] = o[l].trim(); if (!o[l]) delete o[l]; }
    return o;
  }
  const emptyText = o => !o || (typeof o === 'object' && !LANGS.some(l => o[l])) || (typeof o === 'string' && !o.trim());
  function finalize() {
    const r = clone(E); delete r._jsonOpen;
    for (const k of ['title', 'summary', 'equipment', 'notes']) { prune(r[k]); if (emptyText(r[k])) delete r[k]; }
    if (emptyText(r.title)) throw new Error(ui('edNeedTitle'));
    // Ingredientes: se descartan los vacíos y se les da una clave legible en inglés.
    const taken = new Set(), rename = {};
    for (const g of r.ingredients) for (const it of g.items) if (!isTmp(it.id)) taken.add(it.id);
    r.ingredients = r.ingredients.map(g => {
      prune(g.group); if (emptyText(g.group)) delete g.group;
      g.items = g.items.filter(it => {
        delete it._open; prune(it.name); prune(it.note);
        if (emptyText(it.note)) delete it.note;
        if (Number.isNaN(it.qty)) delete it.qty;
        return !emptyText(it.name);
      });
      for (const it of g.items) if (isTmp(it.id)) {
        const base = idSlug(it.name.en || it.name.es || it.name.fr) || 'item';
        let id = base; for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
        taken.add(id); rename[it.id] = id; it.id = id;
      }
      return g;
    }).filter(g => g.items.length);
    const valid = new Set(r.ingredients.flatMap(g => g.items.map(it => it.id)));
    r.steps = r.steps.filter(s => { prune(s.text); return !emptyText(s.text); }).map(s => {
      s.ingredients = (s.ingredients || []).map(k => rename[k] || k).filter(k => valid.has(k));
      if (!s.ingredients.length) delete s.ingredients;
      for (const k of ['timer', 'videoTime']) if (s[k] == null || Number.isNaN(s[k])) delete s[k];
      if (!s.critical) delete s.critical;
      return s;
    });
    if (!r.steps.length) throw new Error(ui('edNeedStep'));
    if (r.tags) { r.tags = r.tags.filter(t => !emptyText(t)); if (!r.tags.length) delete r.tags; }
    for (const k of Object.keys(r.time || {})) if (!(r.time[k] > 0)) delete r.time[k];
    if (!Object.keys(r.time || {}).length) delete r.time;
    if (!(r.servings > 0)) delete r.servings;
    if (r.video && !r.video.url) delete r.video;
    if (r.source && !Object.keys(r.source).some(k => r.source[k])) delete r.source;
    if (r.source?.url && !r.source.type) r.source.type = /youtu|vimeo|tiktok|instagram/i.test(r.source.url) ? 'video' : 'web';
    r.schema = 'chefe/1';
    r.lang ||= L;
    r.updated = new Date().toISOString().slice(0, 10);
    return r;
  }

  // ----- eventos -----
  const onInput = e => {
    const t = e.target; dirty = true;
    if (t.dataset.t) {
      setText(t.dataset.t, t.value);
      if (/\.name$/.test(t.dataset.t) && t.closest('.ed-ing')) {
        const id = getP(t.dataset.t.replace(/\.name$/, '')).id;
        for (const b of root.querySelectorAll('[data-use]')) if (b.dataset.use.endsWith('|' + id)) b.textContent = t.value || '…';
      }
      return;
    }
    if (t.dataset.v) { setP(t.dataset.v, t.value.trim() || undefined); return; }
    if (t.dataset.n) { const v = parseQty(t.value); setP(t.dataset.n, Number.isNaN(v) || Array.isArray(v) ? undefined : v); t.classList.toggle('bad', Number.isNaN(v)); return; }
    if (t.dataset.q) { const it = getP(t.dataset.q), v = parseQty(t.value); if (v === undefined) delete it.qty; else it.qty = v; t.classList.toggle('bad', Number.isNaN(v)); return; }
    if (t.dataset.sec) { const v = parseSec(t.value); setP(t.dataset.sec, Number.isNaN(v) ? undefined : v); t.classList.toggle('bad', Number.isNaN(v)); return; }
    if (t.hasAttribute('data-tags')) {
      const vals = t.value.split(',').map(x => x.trim());
      const tags = (E.tags || []).map(x => typeof x === 'object' ? x : { [L]: x });
      vals.forEach((v, i) => { tags[i] ||= {}; if (v) tags[i][L] = v; else delete tags[i][L]; });
      for (let i = vals.length; i < tags.length; i++) delete tags[i][L];
      E.tags = tags.filter(x => LANGS.some(l => x[l]));
    }
  };
  const onChange = e => {
    const t = e.target; dirty = true;
    if (t.dataset.b) setP(t.dataset.b, t.checked || undefined);
    else if (t.dataset.s) setP(t.dataset.s, t.value || undefined);
    else if (t.dataset.unit) { const it = getP(t.dataset.unit); if (t.value === '__custom') return; if (t.value) it.unit = t.value; else delete it.unit; }
  };
  const move = (arr, i, d) => { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; };
  const parentOf = p => { const ks = path(p); const i = ks.pop(); return [ks.reduce((o, k) => o[k], E), i]; };

  async function onClick(e) {
    const el = e.target.closest('[data-act],[data-el],[data-use]'); if (!el) return;
    if (el.dataset.el) { L = el.dataset.el; draw(); return; }
    if (el.dataset.use) {
      const [p, id] = el.dataset.use.split('|'); const s = getP(p); const set = new Set(s.ingredients || []);
      set.has(id) ? set.delete(id) : set.add(id); s.ingredients = [...set]; dirty = true;
      el.setAttribute('aria-pressed', String(set.has(id))); return;
    }
    e.preventDefault();
    const [act, arg] = el.dataset.act.split(':');
    switch (act) {
      case 'cancel': if (!dirty || confirmLeave()) ctx.cancel(); return;
      case 'save': {
        let r; try { r = finalize(); } catch (err) { ctx.toast(err.message); return; }
        el.disabled = true;
        try { dirty = false; await ctx.save(r, isNew); } catch (err) { dirty = true; el.disabled = false; ctx.toast(err.message || ui('errJson')); }
        return;
      }
      case 'additem': E.ingredients[+arg].items.push({ id: nextId(), name: {} }); break;
      case 'addgroup': E.ingredients.push({ group: {}, items: [{ id: nextId(), name: {} }] }); break;
      case 'delgroup': {
        // Quita el grupo, no sus ingredientes: pasan al grupo vecino.
        const gi = +arg, g = E.ingredients[gi];
        if (E.ingredients.length === 1) { delete g.group; break; }
        E.ingredients[gi > 0 ? gi - 1 : 1].items.push(...g.items); E.ingredients.splice(gi, 1); break;
      }
      case 'addstep': E.steps.push({ text: {}, ingredients: [] }); break;
      case 'up': case 'down': { const [arr, i] = parentOf(arg); move(arr, i, act === 'up' ? -1 : 1); break; }
      case 'del': { const [arr, i] = parentOf(arg); arr.splice(i, 1); break; }
      case 'more': { const it = getP(arg); it._open = !it._open; break; }
      case 'copyedit': ctx.copy(editPrompt(safeJson())); ctx.toast(ui('copied')); return;
      case 'copyjson': ctx.copy(safeJson()); ctx.toast(ui('edJsonCopied')); return;
      case 'applyjson': {
        let r; try { r = parseRecipeText(root.querySelector('#edJson').value); } catch { ctx.toast(ui('errJson')); return; }
        if (!r || typeof r !== 'object' || !r.title) { ctx.toast(ui('errJson')); return; }
        const keepId = E.id;
        for (const k of Object.keys(E)) delete E[k];
        Object.assign(E, r); if (keepId) E.id = keepId;
        E.ingredients ||= []; E.steps ||= []; E.time ||= {};
        for (const g of E.ingredients) for (const it of (g.items ||= [])) it.id ||= nextId();
        dirty = true; ctx.toast(ui('edJsonApplied')); break;
      }
      default: return;
    }
    dirty = true; draw();
  }
  function safeJson() {
    try { const r = finalize(); delete r.updated; return JSON.stringify(r, null, 2); }
    catch { const r = clone(E); delete r._jsonOpen; return JSON.stringify(r, null, 2); }
  }
  const confirmLeave = () => window.confirm(ui('edLeave'));

  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange);
  root.addEventListener('click', onClick);
  const beforeUnload = e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } };
  window.addEventListener('beforeunload', beforeUnload);
  draw();
  // Se llama al salir de la vista.
  return {
    isDirty: () => dirty,
    close() { root.removeEventListener('input', onInput); root.removeEventListener('change', onChange); root.removeEventListener('click', onClick); window.removeEventListener('beforeunload', beforeUnload); },
  };
}

export { AI_PROMPT };
