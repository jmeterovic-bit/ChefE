// Sincronización con Google Drive mediante Google Identity Services.
// Lectura: drive.readonly. Escritura: drive.file (solo archivos que la propia app crea, nada más).
// Estructura esperada en Drive:  ChefE/recetas/*.json  y  ChefE/imagenes/**  (las imágenes se citan
// en la receta por su ruta relativa a "imagenes", p. ej. "tarte-tatin/paso-2.jpg").
import { prefs } from './store.js';

const READ = 'https://www.googleapis.com/auth/drive.readonly';
const WRITE = 'https://www.googleapis.com/auth/drive.file';
const SCOPE = READ + ' ' + WRITE;
const SCOPE_V = 2; // sube cuando cambian los permisos pedidos: fuerza una nueva autorización
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
export const IMPORT_FOLDER = 'ChefE importadas';
const API = 'https://www.googleapis.com/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
let tokenClient = null;
let gisPromise = null;
let rootId = null, recetasId = null, rootOwner = null;

function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) gisPromise = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true; s.onload = res; s.onerror = () => { gisPromise = null; rej(new Error('gis')); };
    document.head.appendChild(s);
  });
  return gisPromise;
}

export function tokenValid() {
  const t = prefs.get('token', null);
  return t && t.exp > Date.now() + 60_000 ? t.access : null;
}

// Pide un token. Debe llamarse desde un clic la primera vez (ventana emergente de Google).
export async function signIn(clientId, interactive = true) {
  if (!clientId) throw new Error('clientId');
  await loadGis();
  return new Promise((res, rej) => {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      hint: prefs.get('driveHint', undefined),
      callback: r => {
        if (r.error) return rej(new Error(r.error));
        prefs.set('token', { access: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000, scope: r.scope || '' });
        prefs.set('driveLinked', true);
        if ((r.scope || '').includes(WRITE)) prefs.set('scopeV', SCOPE_V);
        res(r.access_token);
      },
      error_callback: e => rej(new Error(e?.type || 'auth')),
    });
    const fresh = !prefs.get('driveLinked', false) || prefs.get('scopeV', 1) < SCOPE_V;
    tokenClient.requestAccessToken({ prompt: interactive && fresh ? 'consent' : '' });
  });
}

// ¿El token actual permite crear archivos?
export const canWrite = () => !!tokenValid() && (prefs.get('token', {})?.scope || '').includes(WRITE);
export const needsReauth = () => prefs.get('driveLinked', false) && prefs.get('scopeV', 1) < SCOPE_V;

export function signOut() {
  const t = prefs.get('token', null);
  if (t && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(t.access, () => {});
  prefs.set('token', null); prefs.set('driveLinked', false);
}

async function api(path, params = {}, asBlob = false) {
  const tok = tokenValid();
  if (!tok) throw new Error('auth');
  const u = new URL(API + path);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  const r = await fetch(u, { headers: { Authorization: 'Bearer ' + tok } });
  if (r.status === 401) { prefs.set('token', null); throw new Error('auth'); }
  if (!r.ok) throw new Error('drive ' + r.status);
  return asBlob ? r.blob() : r.json();
}

async function list(q, extra = '') {
  const out = []; let pageToken;
  do {
    const p = { q, fields: `nextPageToken,files(id,name,mimeType,modifiedTime${extra ? ',' + extra : ''})`, pageSize: 1000, spaces: 'drive' };
    if (pageToken) p.pageToken = pageToken;
    const r = await api('/files', p);
    out.push(...r.files); pageToken = r.nextPageToken;
  } while (pageToken);
  return out;
}

const esc = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function findRoot() {
  if (rootId) return rootId;
  const mine = await list(`name='ChefE' and mimeType='${FOLDER}' and trashed=false and 'root' in parents`);
  if (mine.length) { rootOwner = null; return (rootId = mine[0].id); }
  const any = await list(`name='ChefE' and mimeType='${FOLDER}' and trashed=false`, 'owners(emailAddress,me)');
  if (any.length) {
    const o = (any[0].owners || [])[0];
    rootOwner = o && !o.me ? o.emailAddress : null; // carpeta compartida por otra persona
    return (rootId = any[0].id);
  }
  throw new Error('nofolder');
}

// Recorre la carpeta ChefE y devuelve { recipes: [{id,name,path,modifiedTime}], images: {ruta: fileId} }.
export async function scan() {
  rootId = null; recetasId = null;
  const root = await findRoot();
  const recipes = [], images = {};
  const queue = [{ id: root, path: '' }];
  // Carpetas "ChefE importadas": la propia y las que otros usuarios de la app compartieron contigo.
  const extra = await list(`name='${IMPORT_FOLDER}' and mimeType='${FOLDER}' and trashed=false`).catch(() => []);
  for (const f of extra) if (f.id !== root) queue.push({ id: f.id, path: `${IMPORT_FOLDER}-${f.id.slice(0, 6)}` });
  while (queue.length) {
    const { id, path } = queue.shift();
    const files = await list(`'${esc(id)}' in parents and trashed=false`);
    for (const f of files) {
      const p = path ? `${path}/${f.name}` : f.name;
      if (f.mimeType === FOLDER) { queue.push({ id: f.id, path: p }); if (id === root && /^recetas$/i.test(f.name)) recetasId = f.id; }
      else if (/\.json$/i.test(f.name)) recipes.push({ ...f, path: p });
      else if (/^image\//.test(f.mimeType) || /\.(jpe?g|png|webp|gif|svg)$/i.test(f.name)) {
        images[p] = f.id;
        images[p.replace(/^imagenes\//i, '')] = f.id;
      }
    }
  }
  return { recipes, images };
}

export const download = id => api(`/files/${encodeURIComponent(id)}`, { alt: 'media' }, true);

async function createJson(name, text, parent) {
  const meta = { name, mimeType: 'application/json' };
  if (parent) meta.parents = [parent];
  const boundary = 'chefe' + Math.random().toString(36).slice(2);
  const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${text}\r\n--${boundary}--`;
  const r = await fetch(`${UPLOAD}?uploadType=multipart&fields=id,name,modifiedTime`, {
    method: 'POST', body,
    headers: { Authorization: 'Bearer ' + tokenValid(), 'Content-Type': `multipart/related; boundary=${boundary}` },
  });
  if (r.status === 401) { prefs.set('token', null); throw new Error('auth'); }
  if (!r.ok) { const e = new Error('drive ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

// Reemplaza el contenido de una receta que ya está en Drive. Con el permiso drive.file solo funciona
// con archivos que creó ChefE; para los demás Google responde 403 y la app sube una copia nueva.
export async function updateRecipe(fileId, text) {
  if (!canWrite()) throw new Error('scope');
  const r = await fetch(`${UPLOAD}/${encodeURIComponent(fileId)}?uploadType=media&fields=id,name,modifiedTime`, {
    method: 'PATCH', body: text,
    headers: { Authorization: 'Bearer ' + tokenValid(), 'Content-Type': 'application/json; charset=UTF-8' },
  });
  if (r.status === 401) { prefs.set('token', null); throw new Error('auth'); }
  if (!r.ok) { const e = new Error('drive ' + r.status); e.status = r.status; throw e; }
  return r.json();
}

async function createFolder(name) {
  const r = await fetch(`${API}/files?fields=id`, {
    method: 'POST', body: JSON.stringify({ name, mimeType: FOLDER }),
    headers: { Authorization: 'Bearer ' + tokenValid(), 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error('drive ' + r.status);
  return (await r.json()).id;
}

async function shareWith(id, email) {
  const r = await fetch(`${API}/files/${encodeURIComponent(id)}/permissions?sendNotificationEmail=false`, {
    method: 'POST', body: JSON.stringify({ type: 'user', role: 'writer', emailAddress: email }),
    headers: { Authorization: 'Bearer ' + tokenValid(), 'Content-Type': 'application/json' },
  });
  if (!r.ok) throw new Error('drive ' + r.status);
}

// Sube una receta nueva. Intenta ChefE/recetas; si Google no deja escribir ahí con el permiso
// limitado drive.file, la deja en la carpeta "ChefE importadas" (creada por la app), que también se sincroniza.
export async function uploadRecipe(name, text) {
  if (!canWrite()) throw new Error('scope');
  if (!recetasId) {
    try {
      const root = await findRoot();
      const sub = await list(`'${esc(root)}' in parents and name='recetas' and mimeType='${FOLDER}' and trashed=false`);
      recetasId = sub[0]?.id || null;
    } catch {}
  }
  if (recetasId && prefs.get('writeRecetas', true)) {
    try { return { ...(await createJson(name, text, recetasId)), path: 'recetas/' + name }; }
    catch (e) { if (e.status !== 403 && e.status !== 404) throw e; prefs.set('writeRecetas', false); }
  }
  let fid = prefs.get('importFolder', null);
  if (fid) { try { return { ...(await createJson(name, text, fid)), path: `${IMPORT_FOLDER}/${name}` }; } catch (e) { if (e.status !== 404) throw e; } }
  fid = await createFolder(IMPORT_FOLDER); prefs.set('importFolder', fid);
  // Si la carpeta ChefE es de otra persona, se le comparte para que también vea estas recetas.
  if (rootOwner) await shareWith(fid, rootOwner).catch(e => console.warn('ChefE: no se pudo compartir', e));
  return { ...(await createJson(name, text, fid)), path: `${IMPORT_FOLDER}/${name}` };
}
