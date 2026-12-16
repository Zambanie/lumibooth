// Upload hasil sesi ke Google Drive milik admin + link "siapa saja yang punya link".
// OAuth desktop (loopback + PKCE), scope drive.file (hanya file yang dibuat aplikasi ini).
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id';

const MIME = { '.png': 'image/png', '.gif': 'image/gif', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.mp4': 'video/mp4' };

function createDriveService({ getConfig, saveConfig, queueFile, openExternal, onStatus, onSessionLink }) {
  let accessToken = null;
  let accessExpiry = 0;
  let queue = loadQueue();
  let working = false;
  let retryTimer = null;
  const logFile = path.join(path.dirname(queueFile), 'drive-log.txt');

  function log(msg) {
    try {
      const line = `${new Date().toISOString()}  ${msg}\n`;
      fs.appendFileSync(logFile, line, 'utf-8');
      const st = fs.statSync(logFile);
      if (st.size > 512 * 1024) fs.writeFileSync(logFile, fs.readFileSync(logFile, 'utf-8').slice(-256 * 1024));
    } catch (_) {}
  }

  function whyNotConnected() {
    const c = getConfig();
    if (!c.clientId) return 'Client ID kosong';
    if (!c.clientSecret) return 'Client Secret kosong';
    if (!c.refreshToken) return 'Belum login Google (refresh token kosong)';
    return '';
  }

  function loadQueue() {
    try {
      return fs.existsSync(queueFile) ? JSON.parse(fs.readFileSync(queueFile, 'utf-8')) : [];
    } catch (_) {
      return [];
    }
  }
  function persistQueue() {
    fs.mkdirSync(path.dirname(queueFile), { recursive: true });
    fs.writeFileSync(queueFile, JSON.stringify(queue, null, 2), 'utf-8');
  }
  function emit() {
    if (typeof onStatus === 'function') onStatus(getStatus());
  }

  function isConnected() {
    const c = getConfig();
    return Boolean(c.clientId && c.clientSecret && c.refreshToken);
  }

  function getStatus() {
    const c = getConfig();
    return {
      configured: Boolean(c.clientId && c.clientSecret),
      connected: isConnected(),
      email: c.email || '',
      pending: queue.length,
      lastError: c.lastError || '',
    };
  }

  // ---------- OAuth ----------
  function connect() {
    const c = getConfig();
    if (!c.clientId || !c.clientSecret) throw new Error('Isi Client ID dan Client Secret Google terlebih dahulu.');
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const state = crypto.randomBytes(12).toString('hex');

    return new Promise((resolve, reject) => {
      let finished = false;
      const server = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname !== '/') {
          res.writeHead(404).end();
          return;
        }
        const done = (ok, msg) => {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<html><body style="font-family:sans-serif;background:#14110d;color:#f2ebdf;display:grid;place-items:center;height:100vh"><div><h2>${ok ? 'Google Drive terhubung' : 'Gagal menghubungkan'}</h2><p>${msg}</p><p>Silakan kembali ke aplikasi LumiBooth.</p></div></body></html>`);
        };
        try {
          if (url.searchParams.get('state') !== state) throw new Error('State tidak cocok');
          const err = url.searchParams.get('error');
          if (err) throw new Error(err === 'access_denied' ? 'Akses ditolak' : err);
          const code = url.searchParams.get('code');
          const port = server.address().port;
          const tok = await postForm(TOKEN_URL, {
            code,
            client_id: c.clientId,
            client_secret: c.clientSecret,
            redirect_uri: `http://127.0.0.1:${port}`,
            grant_type: 'authorization_code',
            code_verifier: verifier,
          });
          if (!tok.refresh_token) throw new Error('Google tidak memberikan refresh token. Coba putuskan lalu hubungkan ulang.');
          accessToken = tok.access_token;
          accessExpiry = Date.now() + (tok.expires_in - 60) * 1000;
          const about = await api('GET', `${API}/about?fields=user(emailAddress)`);
          saveConfig({ refreshToken: tok.refresh_token, email: about?.user?.emailAddress || '', lastError: '' });
          try {
            await ensureRootFolder();
          } catch (_) {}
          done(true, about?.user?.emailAddress || '');
          finished = true;
          server.close();
          emit();
          kick();
          resolve(getStatus());
        } catch (e) {
          done(false, e.message);
          finished = true;
          server.close();
          reject(e);
        }
      });
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        const params = new URLSearchParams({
          client_id: c.clientId,
          redirect_uri: `http://127.0.0.1:${port}`,
          response_type: 'code',
          scope: SCOPE,
          access_type: 'offline',
          prompt: 'consent',
          code_challenge: challenge,
          code_challenge_method: 'S256',
          state,
        });
        openExternal(`${AUTH_URL}?${params}`);
      });
      setTimeout(() => {
        if (!finished) {
          server.close();
          reject(new Error('Waktu login Google habis (5 menit). Coba lagi.'));
        }
      }, 5 * 60 * 1000);
    });
  }

  function disconnect() {
    accessToken = null;
    accessExpiry = 0;
    saveConfig({ refreshToken: '', email: '', rootFolderId: '', lastError: '' });
    emit();
  }

  async function postForm(url, data) {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(data),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error_description || json.error || `HTTP ${res.status}`);
    return json;
  }

  async function getAccessToken() {
    if (accessToken && Date.now() < accessExpiry) return accessToken;
    const c = getConfig();
    if (!isConnected()) throw new Error('Google Drive belum terhubung');
    try {
      const tok = await postForm(TOKEN_URL, {
        client_id: c.clientId,
        client_secret: c.clientSecret,
        refresh_token: c.refreshToken,
        grant_type: 'refresh_token',
      });
      accessToken = tok.access_token;
      accessExpiry = Date.now() + (tok.expires_in - 60) * 1000;
      return accessToken;
    } catch (e) {
      if (/invalid_grant/i.test(e.message)) {
        saveConfig({ refreshToken: '', lastError: 'Izin Google kedaluwarsa/dicabut. Hubungkan ulang Google Drive.' });
        emit();
      }
      throw e;
    }
  }

  async function api(method, url, body) {
    const token = await getAccessToken();
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json?.error?.message || `Drive HTTP ${res.status}`);
    return json;
  }

  // ---------- Folder ----------
  async function ensureRootFolder() {
    const c = getConfig();
    if (c.rootFolderId) {
      try {
        const f = await api('GET', `${API}/files/${c.rootFolderId}?fields=id,trashed`);
        if (f && !f.trashed) return c.rootFolderId;
      } catch (_) {}
    }
    const f = await api('POST', `${API}/files?fields=id`, {
      name: 'LumiBooth',
      mimeType: 'application/vnd.google-apps.folder',
    });
    saveConfig({ rootFolderId: f.id });
    return f.id;
  }

  async function createSessionFolder(name) {
    const root = await ensureRootFolder();
    const f = await api('POST', `${API}/files?fields=id`, {
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [root],
    });
    await api('POST', `${API}/files/${f.id}/permissions?fields=id`, { role: 'reader', type: 'anyone' });
    return { folderId: f.id, url: `https://drive.google.com/drive/folders/${f.id}?usp=sharing` };
  }

  async function uploadFile(folderId, filePath) {
    const token = await getAccessToken();
    const name = path.basename(filePath);
    const mime = MIME[path.extname(name).toLowerCase()] || 'application/octet-stream';
    const boundary = `lumibooth${crypto.randomBytes(8).toString('hex')}`;
    const meta = JSON.stringify({ name, parents: [folderId] });
    const body = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`),
      fs.readFileSync(filePath),
      Buffer.from(`\r\n--${boundary}--`),
    ]);
    const res = await fetch(UPLOAD, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body,
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      throw new Error(j?.error?.message || `Upload HTTP ${res.status}`);
    }
  }

  // ---------- Antrean ----------
  // item: { sessionId, sessionDir, folderId, url, files: [nama file yang belum terupload], attempts }
  function enqueue(item) {
    queue = queue.filter((q) => q.sessionId !== item.sessionId);
    queue.push({ attempts: 0, ...item });
    persistQueue();
    emit();
    kick();
  }

  function updateMeta(sessionDir, patch) {
    try {
      const p = path.join(sessionDir, 'meta.json');
      const meta = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf-8')) : {};
      fs.writeFileSync(p, JSON.stringify({ ...meta, ...patch }, null, 2), 'utf-8');
    } catch (_) {}
  }

  function kick(delay = 0) {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(work, delay);
  }

  async function work() {
    if (working || !queue.length || !isConnected()) return;
    working = true;
    try {
      while (queue.length) {
        const item = queue[0];
        if (!fs.existsSync(item.sessionDir)) {
          queue.shift();
          persistQueue();
          continue;
        }
        if (!item.folderId) {
          const f = await createSessionFolder(item.sessionId);
          item.folderId = f.folderId;
          item.url = f.url;
          updateMeta(item.sessionDir, { driveFolderId: f.folderId, driveUrl: f.url });
          persistQueue();
          if (typeof onSessionLink === 'function') onSessionLink({ sessionId: item.sessionId, url: f.url });
        }
        while (item.files.length) {
          const fp = path.join(item.sessionDir, item.files[0]);
          if (fs.existsSync(fp)) await uploadFile(item.folderId, fp);
          item.files.shift();
          persistQueue();
        }
        updateMeta(item.sessionDir, { driveStatus: 'uploaded', driveUploadedAt: new Date().toISOString() });
        queue.shift();
        persistQueue();
        saveConfig({ lastError: '' });
        emit();
      }
    } catch (e) {
      const item = queue[0];
      if (item) {
        item.attempts = (item.attempts || 0) + 1;
        persistQueue();
      }
      saveConfig({ lastError: e.message });
      log(`QUEUE gagal (${item?.sessionId}): ${e.message}`);
      emit();
      // Coba lagi: 15 detik, naik bertahap sampai maks 5 menit
      const wait = Math.min(300, 15 * Math.max(1, item?.attempts || 1)) * 1000;
      working = false;
      kick(wait);
      return;
    }
    working = false;
  }

  // Dipanggil saat sesi disimpan. Mengembalikan link Drive bila folder bisa dibuat sekarang.
  async function prepareSession({ sessionId, sessionDir, files }) {
    if (!isConnected()) {
      const why = whyNotConnected();
      log(`SKIP ${sessionId}: ${why}`);
      return { url: null, reason: why };
    }
    let folder = null;
    let reason = '';
    try {
      folder = await Promise.race([
        createSessionFolder(sessionId),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Timeout membuat folder Drive')), 20000)),
      ]);
      updateMeta(sessionDir, { driveFolderId: folder.folderId, driveUrl: folder.url, driveStatus: 'uploading' });
      log(`OK ${sessionId}: folder ${folder.folderId}`);
    } catch (e) {
      reason = e.message;
      log(`FAIL ${sessionId}: ${e.message}`);
      updateMeta(sessionDir, { driveStatus: 'queued' });
      saveConfig({ lastError: e.message });
      emit();
    }
    enqueue({ sessionId, sessionDir, folderId: folder?.folderId || null, url: folder?.url || null, files });
    return { url: folder ? folder.url : null, reason };
  }

  // Hapus otomatis folder sesi yang lebih tua dari N hari (masuk Sampah Drive, dikosongkan Google setelah 30 hari)
  async function cleanupOldSessions() {
    const days = Number(getConfig().retentionDays ?? 5);
    if (!isConnected() || !(days > 0)) return;
    try {
      const root = await ensureRootFolder();
      const cutoff = new Date(Date.now() - days * 86400000).toISOString();
      let pageToken = '';
      let removed = 0;
      do {
        const q = encodeURIComponent(
          `'${root}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false and createdTime < '${cutoff}'`
        );
        const res = await api('GET', `${API}/files?q=${q}&fields=nextPageToken,files(id,name)&pageSize=100${pageToken ? `&pageToken=${pageToken}` : ''}`);
        for (const f of res.files || []) {
          await api('PATCH', `${API}/files/${f.id}?fields=id`, { trashed: true });
          removed += 1;
        }
        pageToken = res.nextPageToken || '';
      } while (pageToken);
      if (removed) log(`CLEANUP: ${removed} folder sesi > ${days} hari dipindah ke Sampah`);
    } catch (e) {
      log(`CLEANUP gagal: ${e.message}`);
    }
  }
  setTimeout(cleanupOldSessions, 30 * 1000);
  setInterval(cleanupOldSessions, 60 * 60 * 1000);

  // Coba lagi berkala (mis. saat internet kembali)
  setInterval(() => kick(), 60 * 1000);

  return { connect, disconnect, getStatus, prepareSession, kick, isConnected, whyNotConnected, cleanupOldSessions, log };
}

module.exports = { createDriveService };
