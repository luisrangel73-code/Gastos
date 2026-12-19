import { CONFIG } from './config.js';
import * as drive from './drive.js';
import { putPending, deletePending, allPending } from './store.js';

const APP_VERSION = '1.3.1';
const $ = (id) => document.getElementById(id);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

const isMobile = /Android|iPhone|iPad/i.test(navigator.userAgent);
const device = /Android/i.test(navigator.userAgent) ? 'android'
  : /Windows/i.test(navigator.userAgent) ? 'windows' : 'otro';

let people = LS.get('gastos.people', CONFIG.DEFAULT_PEOPLE);
let selectedPerson = LS.get('gastos.person', null);
let attachments = []; // {name, type, blob, url}
let histMonth = currentMonth();

// ---------- utilidades ----------
function pad(n) { return String(n).padStart(2, '0'); }
function todayStr() { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function currentMonth() { return todayStr().slice(0, 7); }
function shiftMonth(ym, delta) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
function monthName(ym) {
  const [y, m] = ym.split('-').map(Number);
  const s = new Date(y, m - 1, 1).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  return s.charAt(0).toUpperCase() + s.slice(1);
}
const money = (n) => Number(n).toLocaleString('es-ES', { style: 'currency', currency: CONFIG.CURRENCY });
function parseAmount(s) {
  let t = String(s).trim().replace(/[€\s]/g, '');
  if (!t) return NaN;
  // Admite "1.234,56", "1234,56", "1234.56"
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  return /^-?\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}
function slug(s, max = 40) {
  return String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, max) || 'gasto';
}
function truncBytes(s, maxBytes) {
  const enc = new TextEncoder();
  let out = String(s);
  while (enc.encode(out).length > maxBytes) out = out.slice(0, -1);
  return out;
}
function uuid() {
  return crypto.randomUUID ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16);
    });
}
let toastTimer;
function toast(msg, ms = 2800) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
function clientId() { return CONFIG.CLIENT_ID || LS.get('gastos.clientId', ''); }

// ---------- personas ----------
function renderPeople() {
  const box = $('peopleChips');
  box.innerHTML = '';
  if (!people.includes(selectedPerson)) selectedPerson = people.length === 1 ? people[0] : null;
  for (const p of people) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = p; b.setAttribute('role', 'radio');
    b.setAttribute('aria-checked', String(p === selectedPerson));
    // Tocar la persona ya marcada la desmarca (útil para "solo foto").
    b.onclick = () => { selectedPerson = selectedPerson === p ? null : p; LS.set('gastos.person', selectedPerson); renderPeople(); };
    box.appendChild(b);
  }
}

// ---------- adjuntos ----------
async function compressImage(file) {
  if (file.type === 'application/pdf') return file;
  if (file.type === 'image/png' && file.size < 2_000_000) return file; // capturas pequeñas: sin tocar
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, CONFIG.MAX_IMAGE_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && file.type === 'image/jpeg' && file.size < 1_500_000) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res) => c.toBlob((b) => res(b || file), 'image/jpeg', 0.85));
  } catch {
    return file;
  } finally { URL.revokeObjectURL(url); }
}

async function addFiles(fileList) {
  for (const f of fileList) {
    if (!f || !(f.type.startsWith('image/') || f.type === 'application/pdf')) continue;
    const blob = await compressImage(f);
    attachments.push({ type: blob.type || f.type, blob, url: blob.type.startsWith('image/') ? URL.createObjectURL(blob) : null });
  }
  renderThumbs();
}

function renderThumbs() {
  const box = $('thumbs');
  box.innerHTML = '';
  attachments.forEach((a, i) => {
    const d = document.createElement('div');
    d.className = 'thumb';
    d.innerHTML = a.url ? `<img alt="">` : `<div class="pdf">PDF</div>`;
    if (a.url) d.querySelector('img').src = a.url;
    const x = document.createElement('button');
    x.type = 'button'; x.textContent = '×'; x.setAttribute('aria-label', 'Quitar');
    x.onclick = () => { if (a.url) URL.revokeObjectURL(a.url); attachments.splice(i, 1); renderThumbs(); };
    d.appendChild(x);
    box.appendChild(d);
  });
}

// Cámara: en móvil abre la cámara nativa; en Windows usa la webcam.
let stream = null;
async function openCamera() {
  if (isMobile || !navigator.mediaDevices?.getUserMedia) return $('cameraInput').click();
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 } } });
    $('video').srcObject = stream;
    $('cameraDlg').showModal();
  } catch {
    toast('No se pudo abrir la cámara; elige un archivo.');
    $('galleryInput').click();
  }
}
function closeCamera() {
  stream?.getTracks().forEach((t) => t.stop()); stream = null;
  $('cameraDlg').close();
}
async function takeShot() {
  const v = $('video');
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.9));
  closeCamera();
  if (blob) await addFiles([new File([blob], 'webcam.jpg', { type: 'image/jpeg' })]);
}

// ---------- guardar ----------
async function onSubmit(e) {
  e.preventDefault();
  const err = $('formError');
  err.textContent = '';
  const concepto = $('concepto').value.trim();
  const importeTxt = $('importe').value.trim();
  const importe = importeTxt ? parseAmount(importeTxt) : null;
  const fecha = $('fecha').value;
  const hasPhoto = attachments.length > 0;
  // Con foto, todo lo demás es opcional ("solo foto"): se completará después desde Claude.
  if (!hasPhoto) {
    if (!selectedPerson) return (err.textContent = 'Elige la persona (o añade solo una foto).');
    if (!concepto) return (err.textContent = 'Escribe el concepto (o añade solo una foto).');
    if (importe === null) return (err.textContent = 'Escribe el importe (o añade solo una foto).');
  }
  if (Number.isNaN(importe)) return (err.textContent = 'Importe no válido (ej.: 12,50).');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return (err.textContent = 'Fecha no válida.');
  const incompleto = !selectedPerson || !concepto || importe === null;

  const id = uuid();
  const now = new Date();
  const hhmmss = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const base = `${fecha}_${hhmmss}_${slug(selectedPerson || 'sin-persona', 20)}_${slug(concepto || 'solo-foto', 30)}_${id.slice(0, 6)}`;
  const files = attachments.map((a, i) => {
    const ext = a.type === 'application/pdf' ? 'pdf' : a.type === 'image/png' ? 'png' : 'jpg';
    return { name: `${base}_${i + 1}.${ext}`, type: a.type, blob: a.blob };
  });
  const record = {
    id,
    version: 1,
    persona: selectedPerson || null,
    concepto: concepto || null,
    importe,
    moneda: CONFIG.CURRENCY,
    fecha,
    // true = faltan datos; hay que sacarlos de la foto/captura adjunta
    pendiente_revision: incompleto,
    creado: now.toISOString(),
    dispositivo: device,
    adjuntos: files.map((f) => f.name),
  };

  $('saveBtn').disabled = true;
  try {
    await putPending({ id, base, record, files, done: {} });
    attachments.forEach((a) => a.url && URL.revokeObjectURL(a.url));
    attachments = [];
    renderThumbs();
    $('concepto').value = ''; $('importe').value = ''; $('fecha').value = todayStr();
    toast(incompleto ? 'Foto guardada ✔ (se completará después)' : 'Gasto guardado ✔');
    await updateSyncChip();
    sync(false);
  } catch (ex) {
    err.textContent = 'No se pudo guardar en el dispositivo: ' + ex.message;
  } finally { $('saveBtn').disabled = false; }
}

// ---------- sincronización ----------
// Solo puede haber una subida a la vez. El candado se toma al instante, antes de
// cualquier espera: si no, dos llamadas casi simultáneas (p. ej. el toque en Guardar
// renueva la sesión y el propio Guardar lanza otra subida) pasaban las dos la
// comprobación y subían el mismo gasto dos veces.
let syncing = false;
let syncAgain = false;
async function sync(interactive) {
  if (syncing) { syncAgain = true; return; }
  syncing = true;
  try {
    do {
      syncAgain = false;
      await syncOnce(interactive);
    } while (syncAgain);
  } finally {
    syncing = false;
    await updateSyncChip();
  }
}

async function syncOnce(interactive) {
  const items = await allPending();
  if (!items.length) return;
  if (!navigator.onLine) return;
  try { await drive.getToken(interactive); } catch (e) {
    if (interactive && e.message !== 'NEED_LOGIN') toast(e.message);
    return;
  }
  await updateSyncChip();
  let ok = 0;
  try {
    const rootId = await drive.ensureFolder(CONFIG.ROOT_FOLDER, 'root');
    for (const item of items) {
      const monthId = await drive.ensureFolder(item.record.fecha.slice(0, 7), rootId);
      // Lo que ya esté en Drive con este id no se vuelve a subir (por si una subida
      // anterior se cortó después de crear el archivo).
      const enDrive = new Set((await drive.listFiles(
        `'${monthId}' in parents and trashed=false and ${drive.byAppProperty('gastoId', item.id)}`, 'id,name',
      )).map((x) => x.name));
      for (const f of item.files) {
        if (item.done[f.name] || enDrive.has(f.name)) continue;
        const res = await drive.uploadFile({
          name: f.name, mimeType: f.type, parentId: monthId, blob: f.blob,
          appProperties: { gastoId: item.id, tipo: 'adjunto' },
        });
        item.done[f.name] = res.id;
        await putPending(item); // progreso guardado: no se duplica si se corta
      }
      const r = item.record;
      if (!enDrive.has(`${item.base}.json`)) await drive.uploadFile({
        name: `${item.base}.json`, mimeType: 'application/json', parentId: monthId,
        blob: new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }),
        appProperties: {
          gastoId: r.id, tipo: 'gasto', persona: truncBytes(r.persona || '', 60),
          importe: r.importe === null ? '' : String(r.importe), fecha: r.fecha,
          concepto: truncBytes(r.concepto || '', 100), revisar: r.pendiente_revision ? '1' : '0',
        },
      });
      await deletePending(item.id);
      ok++;
    }
  } catch (e) {
    if (e.status === 404) drive.clearFolderCache();
    if (e.message === 'NEED_LOGIN') { if (interactive) toast('Vuelve a conectar con Google.'); }
    else toast('Error al subir: ' + e.message, 5000);
  } finally {
    if (ok) {
      toast(`${ok} gasto(s) subidos a Drive ✔`);
      if (!$('tab-historial').classList.contains('hidden')) loadHistory();
    }
  }
}

// La sesión de Google dura 1 hora. Para renovarla el navegador exige un toque del
// usuario, así que aprovechamos el primer toque en la app (o el botón Guardar)
// cuando hay gastos pendientes y la sesión ha caducado. Si ya se dio permiso antes,
// la ventana de Google se abre y se cierra sola y la subida sigue automáticamente.
let pendingCount = 0;
let lastAutoRenewFail = 0;
const AUTO_RENEW_PAUSE = 10 * 60_000; // tras un fallo o cancelación, no insistir en 10 min

function autoRenewOnTap(e) {
  // En modo sin ventana renovar saca la página a Google: solo al tocar el chip o Conectar.
  if (drive.usesRedirect()) return;
  if (!clientId() || !navigator.onLine || drive.hasValidToken() || !drive.hasConsented()) return;
  if (Date.now() - lastAutoRenewFail < AUTO_RENEW_PAUSE) return;
  const onSave = !!e.target.closest?.('#saveBtn');
  if (!pendingCount && !onSave) return;
  // El chip de sincronización ya gestiona su propio inicio de sesión.
  if (e.target.closest?.('#syncChip, #settingsDlg')) return;
  // Debe llamarse ya, dentro del toque, sin esperas previas.
  drive.getToken(true)
    .then(() => sync(false))
    .catch(() => { lastAutoRenewFail = Date.now(); updateSyncChip(); });
}

async function updateSyncChip() {
  const chip = $('syncChip');
  const n = (await allPending()).length;
  pendingCount = n;
  chip.classList.toggle('warn', n > 0 || !drive.hasValidToken());
  if (syncing) chip.textContent = 'Subiendo…';
  else if (!clientId()) chip.textContent = 'Configurar';
  else if (n > 0) chip.textContent = `${n} pendiente${n > 1 ? 's' : ''} · subir`;
  else if (!drive.hasValidToken()) chip.textContent = 'Conectar Drive';
  else chip.textContent = 'Sincronizado';
}

async function connect() {
  if (!clientId()) { openSettings(); return; }
  try {
    await drive.getToken(true);
    await syncPeopleFromDrive();
    await sync(false);
    toast('Conectado a Google Drive ✔');
  } catch (e) { toast(e.message === 'NEED_LOGIN' ? 'Inicio de sesión necesario' : e.message, 4000); }
  await updateSyncChip();
  renderAccount();
}

// Lista de personas compartida: Gastos/config.json
async function configFile() {
  const rootId = await drive.ensureFolder(CONFIG.ROOT_FOLDER, 'root');
  const files = await drive.listFiles(`'${rootId}' in parents and trashed=false and ${drive.byAppProperty('tipo', 'config')}`, 'id,name');
  return { rootId, file: files[0] || null };
}
async function syncPeopleFromDrive() {
  try {
    const { file } = await configFile();
    if (!file) { await savePeopleToDrive(); return; }
    const cfg = await drive.readJson(file.id);
    if (Array.isArray(cfg.personas) && cfg.personas.length) {
      people = cfg.personas; LS.set('gastos.people', people); renderPeople();
    }
  } catch (e) { console.warn('config', e); }
}
async function savePeopleToDrive() {
  const { rootId, file } = await configFile();
  const blob = new Blob([JSON.stringify({ personas: people, actualizado: new Date().toISOString() }, null, 2)], { type: 'application/json' });
  if (file) await drive.updateFileContent(file.id, blob);
  else await drive.uploadFile({ name: 'config.json', mimeType: 'application/json', parentId: rootId, blob, appProperties: { tipo: 'config' } });
}

// ---------- historial ----------
async function loadHistory() {
  $('monthLabel').textContent = monthName(histMonth);
  const list = $('histList'), msg = $('histMsg');
  list.innerHTML = ''; $('totals').innerHTML = ''; msg.textContent = 'Cargando…';

  const rows = [];
  for (const p of await allPending()) {
    if (p.record.fecha.startsWith(histMonth)) rows.push({ ...p.record, pending: true });
  }
  let remoteError = '';
  if (drive.hasValidToken()) {
    try {
      const rootId = await drive.findFolder(CONFIG.ROOT_FOLDER, 'root');
      const monthId = rootId && await drive.findFolder(histMonth, rootId);
      if (monthId) {
        const files = await drive.listFiles(`'${monthId}' in parents and trashed=false and ${drive.byAppProperty('tipo', 'gasto')}`);
        for (const f of files) {
          const a = f.appProperties || {};
          rows.push({
            id: a.gastoId, persona: a.persona || null, concepto: a.concepto || null,
            importe: a.importe ? Number(a.importe) : null, fecha: a.fecha, pending: false,
          });
        }
      }
    } catch (e) { remoteError = e.message === 'NEED_LOGIN' ? 'Conecta con Drive para ver lo ya subido.' : e.message; }
  } else remoteError = 'Conecta con Drive para ver lo ya subido.';

  rows.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
  const byPerson = {};
  let total = 0, porRevisar = 0;
  for (const r of rows) {
    const persona = r.persona || 'Sin asignar';
    if (r.importe !== null && r.importe !== undefined) {
      total += r.importe;
      byPerson[persona] = (byPerson[persona] || 0) + r.importe;
    }
    const incompleto = !r.persona || !r.concepto || r.importe === null || r.importe === undefined;
    if (incompleto) porRevisar++;
    const li = document.createElement('li');
    li.innerHTML = `<div class="info"><div class="c"></div><div class="muted small"></div></div><div class="amt"></div>`;
    li.querySelector('.c').textContent = r.concepto || '📷 Solo foto';
    li.querySelector('.muted').textContent = `${r.fecha?.split('-').reverse().join('/')} · ${persona}`;
    if (r.pending) li.querySelector('.c').insertAdjacentHTML('beforeend', '<span class="tag">pendiente</span>');
    if (incompleto) li.querySelector('.c').insertAdjacentHTML('beforeend', '<span class="tag">por revisar</span>');
    li.querySelector('.amt').textContent = r.importe === null || r.importe === undefined ? '— €' : money(r.importe);
    const del = document.createElement('button');
    del.className = 'icon-btn del'; del.type = 'button'; del.textContent = '🗑'; del.setAttribute('aria-label', 'Eliminar');
    del.onclick = () => removeGasto(r);
    li.appendChild(del);
    list.appendChild(li);
  }
  const tot = $('totals');
  const card = (_label, value, cls = '') => `<div class="tot ${cls}"><span class="muted small"></span><b>${money(value)}</b></div>`;
  tot.innerHTML = card('Total', total, 'all') + Object.keys(byPerson).map((p) => card(p, byPerson[p])).join('');
  [...tot.querySelectorAll('.tot span')].forEach((s, i) => { s.textContent = i === 0 ? 'Total del mes' : Object.keys(byPerson)[i - 1]; });
  const aviso = porRevisar ? `${porRevisar} registro(s) solo con foto: el total no incluye su importe hasta revisarlos.` : '';
  msg.textContent = rows.length ? [aviso, remoteError].filter(Boolean).join(' ') : (remoteError || 'No hay gastos este mes.');
}

async function removeGasto(r) {
  if (!confirm(`¿Eliminar "${r.concepto || 'Solo foto'}" (${r.importe == null ? 'sin importe' : money(r.importe)})?\nSe moverá a la papelera de Drive.`)) return;
  try {
    if (r.pending) await deletePending(r.id);
    else {
      await drive.getToken(true);
      const files = await drive.listFiles(`trashed=false and ${drive.byAppProperty('gastoId', r.id)}`, 'id');
      for (const f of files) await drive.trashFile(f.id);
    }
    toast('Eliminado');
  } catch (e) { toast('No se pudo eliminar: ' + e.message, 4000); }
  await updateSyncChip();
  loadHistory();
}

// ---------- ajustes ----------
function renderAccount() {
  const box = $('accountBox');
  const connected = drive.hasValidToken();
  box.innerHTML = `<span></span><button type="button" class="btn secondary"></button>`;
  box.querySelector('span').textContent = connected ? '✔ Conectado a Google Drive' : 'No conectado a Google Drive';
  const b = box.querySelector('button');
  b.textContent = connected ? 'Desconectar' : 'Conectar';
  b.onclick = async () => {
    if (connected) { drive.signOut(); renderAccount(); updateSyncChip(); }
    else { await saveClientIdFromInput(); await connect(); }
  };
}
async function saveClientIdFromInput() {
  const v = $('clientIdInput').value.trim();
  if (!CONFIG.CLIENT_ID && v && v !== LS.get('gastos.clientId', '')) {
    LS.set('gastos.clientId', v);
    await drive.initAuth(v).catch((e) => toast(e.message));
  }
}
function openSettings() {
  $('peopleInput').value = people.join('\n');
  $('clientIdInput').value = clientId();
  $('clientIdInput').disabled = !!CONFIG.CLIENT_ID;
  $('redirectMode').checked = drive.usesRedirect();
  $('redirectUri').textContent = drive.redirectUri();
  renderAccount();
  $('settingsDlg').showModal();
}
async function onSettingsClose() {
  if ($('settingsDlg').returnValue !== 'ok') return;
  await saveClientIdFromInput();
  if ($('redirectMode').checked !== drive.usesRedirect()) {
    drive.setRedirectMode($('redirectMode').checked);
    if (clientId()) await drive.initAuth(clientId()).catch((e) => toast(e.message));
  }
  const list = $('peopleInput').value.split('\n').map((s) => s.trim()).filter(Boolean);
  const unique = [...new Set(list)];
  if (unique.length && unique.join('|') !== people.join('|')) {
    people = unique; LS.set('gastos.people', people); renderPeople();
    if (drive.hasValidToken()) savePeopleToDrive().then(() => toast('Personas guardadas en Drive ✔')).catch((e) => toast(e.message));
    else toast('Guardado en este dispositivo. Conecta Drive para compartirlo.');
  }
  updateSyncChip();
}

// Capturas recibidas con "Compartir" desde otra app (Android)
async function loadSharedFiles() {
  if (!new URLSearchParams(location.search).has('shared') || !('caches' in window)) return;
  history.replaceState(null, '', location.pathname);
  const cache = await caches.open('shared-files');
  const files = [];
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    const blob = await res.blob();
    files.push(new File([blob], 'compartido', { type: blob.type }));
    await cache.delete(req);
  }
  if (files.length) { await addFiles(files); toast('Imagen recibida: completa los datos y guarda.'); }
}

// ---------- arranque ----------
function switchTab(name) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $('tab-nuevo').classList.toggle('hidden', name !== 'nuevo');
  $('tab-historial').classList.toggle('hidden', name !== 'historial');
  if (name === 'historial') loadHistory();
}

function init() {
  $('fecha').value = todayStr();
  renderPeople();
  if (!isMobile) $('pasteHint').classList.remove('hidden');

  $('gastoForm').addEventListener('submit', onSubmit);
  $('cameraBtn').onclick = openCamera;
  $('galleryBtn').onclick = () => $('galleryInput').click();
  $('cameraInput').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  $('galleryInput').onchange = (e) => { addFiles(e.target.files); e.target.value = ''; };
  $('camCancel').onclick = closeCamera;
  $('camShot').onclick = takeShot;
  $('cameraDlg').addEventListener('close', () => { stream?.getTracks().forEach((t) => t.stop()); stream = null; });

  // Pegar captura (Ctrl+V) y arrastrar imágenes
  document.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.items || [])].filter((i) => i.kind === 'file').map((i) => i.getAsFile());
    if (files.length) { e.preventDefault(); switchTab('nuevo'); addFiles(files); }
  });
  const form = $('gastoForm');
  form.addEventListener('dragover', (e) => { e.preventDefault(); form.classList.add('dragover'); });
  form.addEventListener('dragleave', () => form.classList.remove('dragover'));
  form.addEventListener('drop', (e) => { e.preventDefault(); form.classList.remove('dragover'); addFiles(e.dataTransfer.files); });

  document.querySelectorAll('.tab').forEach((t) => (t.onclick = () => switchTab(t.dataset.tab)));
  $('prevMonth').onclick = () => { histMonth = shiftMonth(histMonth, -1); loadHistory(); };
  $('nextMonth').onclick = () => { histMonth = shiftMonth(histMonth, 1); loadHistory(); };
  $('reloadHist').onclick = loadHistory;

  $('settingsBtn').onclick = openSettings;
  $('settingsDlg').addEventListener('close', onSettingsClose);
  $('syncChip').onclick = async () => {
    if (!clientId()) return openSettings();
    if (!drive.hasValidToken()) return connect();
    sync(true);
  };

  document.addEventListener('click', autoRenewOnTap, true);
  window.addEventListener('online', () => sync(false));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    // Si la app quedó abierta de un día para otro y el formulario está vacío, actualiza la fecha.
    if (!$('concepto').value && !$('importe').value) $('fecha').value = todayStr();
    sync(false);
  });

  // Vuelta de Google en el modo sin ventana (#access_token=... en la dirección).
  const back = drive.consumeRedirectResult();
  if (clientId()) {
    if (back?.retry) { drive.initAuth(clientId()).then(() => drive.redirectLoginNow(false)); return; }
    drive.initAuth(clientId()).then(() => { if (drive.hasValidToken()) syncPeopleFromDrive(); })
      .catch((e) => console.warn(e));
  }
  if (back?.ok) toast('Conectado a Google Drive ✔');
  else if (back?.error) toast(back.error, 5000);
  updateSyncChip();
  sync(false);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW', e));
  }
  loadSharedFiles();
  console.info('Gastos', APP_VERSION, device);
}

init();
