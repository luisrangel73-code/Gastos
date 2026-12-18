// Acceso a Google Drive con Google Identity Services (token OAuth en el navegador).
// Permiso "drive.file": la app solo ve los archivos/carpetas que ella misma crea.
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const TOKEN_KEY = 'gastos.token';
const FOLDERS_KEY = 'gastos.folders';
// Marca que este dispositivo ya dio permiso alguna vez: permite renovar la sesión
// sin preguntar (la ventana de Google se abre y se cierra sola).
const CONSENT_KEY = 'gastos.consented';

let tokenClient = null;
let pending = null; // promesa de token en curso

function loadToken() {
  try {
    const t = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null');
    if (t && t.exp > Date.now() + 60_000) return t.value;
  } catch {}
  return null;
}

function saveToken(value, expiresIn) {
  try {
    localStorage.setItem(TOKEN_KEY, JSON.stringify({ value, exp: Date.now() + expiresIn * 1000 }));
  } catch {}
}

export function hasValidToken() {
  return !!loadToken();
}

export function hasConsented() {
  // Quien ya tenía la app conectada antes de esta versión guarda un token (aunque caducado).
  try { return localStorage.getItem(CONSENT_KEY) === '1' || !!localStorage.getItem(TOKEN_KEY); } catch { return false; }
}

export function signOut() {
  const t = loadToken();
  try {
    localStorage.removeItem(TOKEN_KEY); localStorage.removeItem(FOLDERS_KEY); localStorage.removeItem(CONSENT_KEY);
  } catch {}
  if (t && window.google?.accounts?.oauth2) google.accounts.oauth2.revoke(t, () => {});
}

function waitForGis() {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    (function check() {
      if (window.google?.accounts?.oauth2) return resolve();
      if (Date.now() - start > 15000) return reject(new Error('No se pudo cargar el inicio de sesión de Google (¿sin conexión?)'));
      setTimeout(check, 100);
    })();
  });
}

export async function initAuth(clientId) {
  await waitForGis();
  tokenClient = google.accounts.oauth2.initTokenClient({
    client_id: clientId,
    scope: SCOPE,
    callback: () => {},
  });
}

// interactive=true abre la ventana de Google (debe llamarse desde un clic, sin
// esperas antes, o el navegador la bloquea). Si ya se dio permiso antes, la
// ventana se cierra sola sin pedir nada.
export function getToken(interactive = false) {
  const t = loadToken();
  if (t) return Promise.resolve(t);
  if (pending) return pending; // ya hay una renovación en curso: esperarla
  if (!interactive) return Promise.reject(new Error('NEED_LOGIN'));
  if (!tokenClient) return Promise.reject(new Error('Falta el ID de cliente de Google (Ajustes)'));
  pending = new Promise((resolve, reject) => {
    tokenClient.callback = (resp) => {
      pending = null;
      if (resp.error) return reject(new Error(resp.error_description || resp.error));
      saveToken(resp.access_token, Number(resp.expires_in) || 3600);
      try { localStorage.setItem(CONSENT_KEY, '1'); } catch {}
      resolve(resp.access_token);
    };
    tokenClient.error_callback = (err) => {
      pending = null;
      const e = new Error(err?.type === 'popup_failed_to_open'
        ? 'El navegador bloqueó la ventana de Google'
        : (err?.message || 'Inicio de sesión cancelado'));
      e.type = err?.type;
      reject(e);
    };
    tokenClient.requestAccessToken({ prompt: '' });
  });
  return pending;
}

async function request(url, opts = {}) {
  const token = await getToken(false);
  const res = await fetch(url, {
    ...opts,
    headers: { ...(opts.headers || {}), Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    try { localStorage.setItem(CONSENT_KEY, '1'); localStorage.removeItem(TOKEN_KEY); } catch {}
    throw new Error('NEED_LOGIN');
  }
  if (!res.ok) {
    const text = await res.text();
    const err = new Error(`Drive ${res.status}: ${text.slice(0, 200)}`);
    err.status = res.status;
    throw err;
  }
  return res;
}

const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

export async function listFiles(q, fields = 'id,name,appProperties,createdTime') {
  const out = [];
  let pageToken = '';
  do {
    const params = new URLSearchParams({
      q, fields: `nextPageToken,files(${fields})`, pageSize: '1000',
      orderBy: 'createdTime', spaces: 'drive',
    });
    if (pageToken) params.set('pageToken', pageToken);
    const data = await (await request(`${API}/files?${params}`)).json();
    out.push(...(data.files || []));
    pageToken = data.nextPageToken || '';
  } while (pageToken);
  return out;
}

function folderCache() {
  try { return JSON.parse(localStorage.getItem(FOLDERS_KEY) || '{}'); } catch { return {}; }
}

export function clearFolderCache() {
  try { localStorage.removeItem(FOLDERS_KEY); } catch {}
}

// Busca una carpeta por nombre dentro de parentId; si no existe, la crea.
export async function findFolder(name, parentId) {
  const key = `${parentId}/${name}`;
  const cache = folderCache();
  if (cache[key]) return cache[key];
  const q = `name='${esc(name)}' and mimeType='application/vnd.google-apps.folder' and '${parentId}' in parents and trashed=false`;
  const found = await listFiles(q, 'id,name');
  const id = found[0]?.id || null;
  if (id) {
    cache[key] = id;
    try { localStorage.setItem(FOLDERS_KEY, JSON.stringify(cache)); } catch {}
  }
  return id;
}

export async function ensureFolder(name, parentId) {
  const existing = await findFolder(name, parentId);
  if (existing) return existing;
  const res = await request(`${API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] }),
  });
  const { id } = await res.json();
  const cache = folderCache();
  cache[`${parentId}/${name}`] = id;
  try { localStorage.setItem(FOLDERS_KEY, JSON.stringify(cache)); } catch {}
  return id;
}

export async function uploadFile({ name, mimeType, parentId, blob, appProperties }) {
  const meta = { name, mimeType, parents: [parentId] };
  if (appProperties) meta.appProperties = appProperties;
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
  form.append('file', blob, name);
  const res = await request(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', body: form });
  return res.json();
}

export async function updateFileContent(fileId, blob) {
  const res = await request(`${UPLOAD}/${fileId}?uploadType=media&fields=id`, {
    method: 'PATCH', headers: { 'Content-Type': blob.type || 'application/octet-stream' }, body: blob,
  });
  return res.json();
}

export async function readJson(fileId) {
  return (await request(`${API}/files/${fileId}?alt=media`)).json();
}

export async function trashFile(fileId) {
  await request(`${API}/files/${fileId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
}

export function byAppProperty(key, value) {
  return `appProperties has { key='${esc(key)}' and value='${esc(value)}' }`;
}
