// Sincronización con Google Drive (solo lectura) mediante Google Identity Services.
// Estructura esperada en Drive:  ChefE/recetas/*.json  y  ChefE/imagenes/**  (las imágenes se citan
// en la receta por su ruta relativa a "imagenes", p. ej. "tarte-tatin/paso-2.jpg").
import { prefs } from './store.js';

const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const API = 'https://www.googleapis.com/drive/v3';
const FOLDER = 'application/vnd.google-apps.folder';
let tokenClient = null;
let gisPromise = null;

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
        prefs.set('token', { access: r.access_token, exp: Date.now() + (r.expires_in || 3600) * 1000 });
        prefs.set('driveLinked', true);
        res(r.access_token);
      },
      error_callback: e => rej(new Error(e?.type || 'auth')),
    });
    tokenClient.requestAccessToken({ prompt: interactive && !prefs.get('driveLinked', false) ? 'consent' : '' });
  });
}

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

async function list(q) {
  const out = []; let pageToken;
  do {
    const p = { q, fields: 'nextPageToken,files(id,name,mimeType,modifiedTime)', pageSize: 1000, spaces: 'drive' };
    if (pageToken) p.pageToken = pageToken;
    const r = await api('/files', p);
    out.push(...r.files); pageToken = r.nextPageToken;
  } while (pageToken);
  return out;
}

const esc = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

async function findRoot() {
  const mine = await list(`name='ChefE' and mimeType='${FOLDER}' and trashed=false and 'root' in parents`);
  if (mine.length) return mine[0].id;
  const any = await list(`name='ChefE' and mimeType='${FOLDER}' and trashed=false`);
  if (any.length) return any[0].id;
  throw new Error('nofolder');
}

// Recorre la carpeta ChefE y devuelve { recipes: [{id,name,path,modifiedTime}], images: {ruta: fileId} }.
export async function scan() {
  const root = await findRoot();
  const recipes = [], images = {};
  const queue = [{ id: root, path: '' }];
  while (queue.length) {
    const { id, path } = queue.shift();
    const files = await list(`'${esc(id)}' in parents and trashed=false`);
    for (const f of files) {
      const p = path ? `${path}/${f.name}` : f.name;
      if (f.mimeType === FOLDER) queue.push({ id: f.id, path: p });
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
