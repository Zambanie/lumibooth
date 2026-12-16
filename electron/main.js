const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const QRCode = require('qrcode');
const { GIFEncoder, quantize, applyPalette } = require('gifenc');
const { createShareServer } = require('./server');
const { createTunnelManager } = require('./tunnel');
const { createPaymentService } = require('./payment');
const { decodeQrisImage } = require('./qris');
const { createDriveService } = require('./gdrive');

let mainWindow = null;
let hotWatcher = null;
const seenHotFiles = new Set();

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function getEventsRootDir() {
  return path.join(app.getPath('userData'), 'events');
}

function sanitizeId(raw) {
  return String(raw || '').replace(/[^a-zA-Z0-9_-]/g, '');
}

function getEventDir(eventId) {
  const safe = sanitizeId(eventId);
  if (!safe) throw new Error('ID event tidak valid');
  return path.join(getEventsRootDir(), safe);
}

function createDefaultEventConfig(overrides = {}) {
  const id = overrides.id || `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const rawPay = overrides.payment || {};
  const rawSs = overrides.sessionSettings || {};
  return {
    id,
    name: 'New Photobooth Event',
    subtitle: 'SPECIAL CELEBRATION',
    eventDate: new Date().toISOString().slice(0, 10),
    venue: '',
    description: '',
    accentColor: '#c89d5c',
    coverImageDataUrl: '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    sessionSettings: {
      countdownSeconds: 3,
      maxRetake: 3,
      sessionTimerSeconds: 300,
      autoIdleSeconds: 60,
      mirrorPreview: true,
      mirrorSave: true,
      flashEnabled: true,
      soundEnabled: true,
      livePhotoEnabled: true,
      slideshowGifEnabled: true,
      boomerangEnabled: true,
      paperSize: '4R',
      ...rawSs,
    },
    payment: {
      useQris: rawPay.useQris ?? rawPay.enabled ?? true,
      sessionPrice: rawPay.sessionPrice ?? 20000,
      includedPrints: rawPay.includedPrints ?? 1,
      defaultPrintSize: rawPay.defaultPrintSize || rawSs.paperSize || '4R',
      extraPrintPrice: rawPay.extraPrintPrice ?? 15000,
      qrisImageDataUrl: rawPay.qrisImageDataUrl || '',
      qrisPayload: rawPay.qrisPayload || '',
      instructions: rawPay.instructions || 'Scan QRIS untuk membayar sesuai nominal yang tertera.',
      verificationPin: rawPay.verificationPin || '',
    },
    templates: [],
    ...overrides,
    id,
    sessionSettings: {
      countdownSeconds: 3,
      maxRetake: 3,
      sessionTimerSeconds: 300,
      autoIdleSeconds: 60,
      mirrorPreview: true,
      mirrorSave: true,
      flashEnabled: true,
      soundEnabled: true,
      livePhotoEnabled: true,
      slideshowGifEnabled: true,
      boomerangEnabled: true,
      paperSize: '4R',
      ...rawSs,
    },
    payment: {
      useQris: rawPay.useQris ?? rawPay.enabled ?? true,
      sessionPrice: rawPay.sessionPrice ?? 20000,
      includedPrints: rawPay.includedPrints ?? 1,
      defaultPrintSize: rawPay.defaultPrintSize || rawSs.paperSize || '4R',
      extraPrintPrice: rawPay.extraPrintPrice ?? 15000,
      qrisImageDataUrl: rawPay.qrisImageDataUrl || '',
      qrisPayload: rawPay.qrisPayload || '',
      instructions: rawPay.instructions || 'Scan QRIS untuk membayar sesuai nominal yang tertera.',
      verificationPin: rawPay.verificationPin || '',
    },
  };
}

function listAllEvents() {
  const root = getEventsRootDir();
  if (!fs.existsSync(root)) return [];
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const events = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const jsonPath = path.join(root, entry.name, 'event.json');
    if (!fs.existsSync(jsonPath)) continue;
    try {
      const data = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
      events.push(data);
    } catch (_) {}
  }
  events.sort((a, b) => new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0));
  return events;
}

function saveEventToDisk(eventObj) {
  const normalized = createDefaultEventConfig(eventObj);
  normalized.updatedAt = new Date().toISOString();
  const dir = getEventDir(normalized.id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'event.json'), JSON.stringify(normalized, null, 2), 'utf-8');
  return normalized;
}

function loadEventFromDisk(eventId) {
  const jsonPath = path.join(getEventDir(eventId), 'event.json');
  if (!fs.existsSync(jsonPath)) return null;
  return JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
}

function getDefaultSettings() {
  return {
    brandName: 'Athelier Booth',
    brandSubtitle: 'Photobooth acara & pernikahan',
    brandLogoDataUrl: '',
    eventTitle: 'The Reception',
    idleCoverDataUrl: '',
    outputDir: path.join(app.getPath('pictures'), 'AtelierBooth'),
    cameraId: '',
    cameraMode: 'webcam',
    hotFolderPath: '',
    mirrorPreview: true,
    mirrorSave: true,
    countdownSeconds: 3,
    sessionTimerSeconds: 300,
    maxRetake: 3,
    autoIdleSeconds: 60,
    adminPin: '',
    flashEnabled: true,
    soundEnabled: true,
    livePhotoEnabled: true,
    slideshowGifEnabled: true,
    printerName: '',
    silentPrint: false,
    paperSize: '4x6',
    preferredLanIp: '',
    serverPort: 4820,
    publicQrEnabled: true,
    cloudflareToken: '',
    customPublicBaseUrl: '',
    kioskFullscreen: false,
    waMessageTemplate: 'Terima kasih telah hadir di acara kami. Unduh foto & GIF kenanganmu di sini: {link}',
    paymentGateway: {
      provider: 'none',
      isProduction: false,
      midtransServerKey: '',
      xenditSecretKey: '',
      xenditWebhookToken: '',
      danaNotifSecret: '',
    },
    googleDrive: {
      enabled: true,
      clientId: '',
      clientSecret: '',
      refreshToken: '',
      email: '',
      rootFolderId: '',
      lastError: '',
      retentionDays: 5,
    },
  };
}

let settings = getDefaultSettings();

function loadSettings() {
  const filePath = getSettingsPath();
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      settings = { ...getDefaultSettings(), ...parsed };
      settings.paymentGateway = { ...getDefaultSettings().paymentGateway, ...(parsed.paymentGateway || {}) };
      settings.googleDrive = { ...getDefaultSettings().googleDrive, ...(parsed.googleDrive || {}) };
      // Migrasi nama brand lama
      if (settings.brandName === 'Atelier Booth' || settings.brandName === 'ATELIER BOOTH PRO') settings.brandName = 'Athelier Booth';
      if (settings.brandSubtitle === 'EVENT & WEDDING PHOTOGRAPHY') settings.brandSubtitle = 'Photobooth acara & pernikahan';
    } catch (_) {
      settings = getDefaultSettings();
    }
  }
  fs.mkdirSync(settings.outputDir, { recursive: true });
  if (!settings.paymentGateway.danaNotifSecret) {
    settings.paymentGateway.danaNotifSecret = require('crypto').randomBytes(16).toString('hex');
    persistSettings();
  }
}

function persistSettings() {
  fs.mkdirSync(path.dirname(getSettingsPath()), { recursive: true });
  fs.writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf-8');
}

const paymentService = createPaymentService({
  getEventDir,
  loadEvent: loadEventFromDisk,
  getSettings: () => settings,
});

const shareServer = createShareServer({
  getOutputDir: () => settings.outputDir,
  getBrandName: () => settings.brandName,
  onPaymentWebhook: (payload) => paymentService.handleProviderWebhook(payload),
});

const tunnelManager = createTunnelManager({
  onStatusChange: (info) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('tunnel:status', info);
    }
  },
});

const driveService = createDriveService({
  getConfig: () => settings.googleDrive || {},
  saveConfig: (patch) => {
    settings.googleDrive = { ...(settings.googleDrive || {}), ...patch };
    persistSettings();
  },
  queueFile: path.join(app.getPath('userData'), 'drive-queue.json'),
  openExternal: (url) => shell.openExternal(url),
  onStatus: (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('drive:status', status);
  },
  onSessionLink: async ({ sessionId, url }) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const qrDataUrl = await QRCode.toDataURL(url, { margin: 2, width: 360, color: { dark: '#18181B', light: '#FFFFFF' } });
    mainWindow.webContents.send('drive:session-link', { sessionId, url, qrDataUrl });
  },
});

function getShareBaseUrl() {
  const t = tunnelManager.getInfo();
  if (settings.publicQrEnabled && t.publicUrl) {
    return t.publicUrl.replace(/\/+$/, '');
  }
  const srv = shareServer.getStatus(settings.preferredLanIp);
  return `http://${srv.chosenIp}:${srv.port}`;
}

function stopHotFolderWatcher() {
  if (hotWatcher) {
    hotWatcher.close();
    hotWatcher = null;
  }
}

function startHotFolderWatcher() {
  stopHotFolderWatcher();
  if (settings.cameraMode !== 'hotfolder' || !settings.hotFolderPath) return;
  if (!fs.existsSync(settings.hotFolderPath)) return;

  try {
    for (const f of fs.readdirSync(settings.hotFolderPath)) {
      seenHotFiles.add(f);
    }
  } catch (_) {}

  hotWatcher = fs.watch(settings.hotFolderPath, (_eventType, filename) => {
    if (!filename) return;
    if (!/\.(jpe?g|png)$/i.test(filename)) return;
    if (seenHotFiles.has(filename)) return;
    seenHotFiles.add(filename);

    const fullPath = path.join(settings.hotFolderPath, filename);
    setTimeout(() => {
      if (!fs.existsSync(fullPath)) return;
      try {
        const buf = fs.readFileSync(fullPath);
        if (buf.length < 1024) return;
        const ext = path.extname(filename).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
        const dataUrl = `data:${ext};base64,${buf.toString('base64')}`;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('hotfolder:new-photo', { filename, dataUrl });
        }
      } catch (_) {}
    }, 450);
  });
}

function decodeDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl || '');
  if (!match) return null;
  return Buffer.from(match[2], 'base64');
}

function createWindow() {
  const appIcon = path.join(__dirname, '..', 'renderer', 'assets', 'logo.png');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    icon: fs.existsSync(appIcon) ? appIcon : undefined,
    minWidth: 980,
    minHeight: 680,
    backgroundColor: '#FAF8F5',
    autoHideMenuBar: true,
    title: settings.brandName || 'Athelier Booth',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (settings.kioskFullscreen) {
    mainWindow.setFullScreen(true);
  }

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  if (process.argv.includes('--dev')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  if (process.argv.includes('--smoke-test')) {
    const errors = [];
    mainWindow.webContents.on('console-message', (_e, level, msg) => {
      if (level >= 3) errors.push(msg);
    });
    mainWindow.webContents.once('did-finish-load', async () => {
      try {
        const probe = await mainWindow.webContents.executeJavaScript(`({
          title: document.getElementById("ui-brand-name")?.textContent,
          hasDesigner: typeof window.TemplateDesigner?.open === 'function',
          hasRenderer: typeof window.BoothRenderer?.renderTemplateComposition === 'function',
          hasEventsApi: typeof window.lumibooth?.saveEvent === 'function',
          hasPaymentApi:
            typeof window.lumibooth?.createPayment === 'function' &&
            typeof window.lumibooth?.canStartSession === 'function' &&
            typeof window.lumibooth?.printAuthorized === 'function',
          screens: document.querySelectorAll('.screen').length
        })`);
        console.log('ELECTRON_UI_LOADED', { ...probe, errors });
        if (errors.length > 0 || !probe.hasDesigner || !probe.hasRenderer || !probe.hasEventsApi || !probe.hasPaymentApi) {
          process.exit(1);
        }
        setTimeout(() => app.quit(), 400);
      } catch (err) {
        console.error(err);
        process.exit(1);
      }
    });
  }
}

function buildPrintHtml({ imageDataUrl, paperSize }) {
  const specs = {
    '2R': { width: '2.5in', height: '3.5in', filter: 'none' },
    '4R': { width: '4in', height: '6in', filter: 'none' },
    '4x6': { width: '4in', height: '6in', filter: 'none' },
    '2x6': { width: '2in', height: '6in', filter: 'none' },
    '58mm': { width: '58mm', height: '140mm', filter: 'grayscale(100%) contrast(135%)' },
    '80mm': { width: '80mm', height: '180mm', filter: 'grayscale(100%) contrast(135%)' },
    A4: { width: '210mm', height: '297mm', filter: 'none' },
  };
  const spec = specs[paperSize] || specs['4R'];

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="UTF-8" />
  <style>
    @page {
      size: ${spec.width} ${spec.height};
      margin: 0;
    }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    img {
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
      filter: ${spec.filter};
    }
  </style>
</head>
<body>
  <img id="print-img" src="${imageDataUrl}" />
</body>
</html>`;
}

app.whenReady().then(async () => {
  loadSettings();
  setTimeout(() => driveService.kick(), 5000);
  const started = await shareServer.start(settings.serverPort);
  tunnelManager.start({
    port: started.port,
    enabled: Boolean(settings.publicQrEnabled),
    customToken: settings.cloudflareToken,
    customPublicBaseUrl: settings.customPublicBaseUrl,
  });
  startHotFolderWatcher();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  stopHotFolderWatcher();
  tunnelManager.stop();
  shareServer.stop();
  if (process.platform !== 'darwin') app.quit();
});

// =========================================================
// Event, Template & Payment Transaction IPC Handlers
// =========================================================
ipcMain.handle('event:list', () => listAllEvents());

ipcMain.handle('event:get', (_event, eventId) => loadEventFromDisk(eventId));

ipcMain.handle('event:save', (_event, eventObj) => saveEventToDisk(eventObj));

ipcMain.handle('event:delete', (_event, eventId) => {
  const dir = getEventDir(eventId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }
  return false;
});

ipcMain.handle('event:duplicate', (_event, eventId) => {
  const src = loadEventFromDisk(eventId);
  if (!src) throw new Error('Event tidak ditemukan');
  const copy = {
    ...src,
    id: `evt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: `${src.name} (Copy)`,
    createdAt: new Date().toISOString(),
    templates: (src.templates || []).map((t) => ({
      ...t,
      id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    })),
  };
  return saveEventToDisk(copy);
});

ipcMain.handle('payment:provider-info', () => paymentService.getProviderInfo());

ipcMain.handle('payment:create', (_event, payload) => paymentService.createTransaction(payload));

ipcMain.handle('payment:status', (_event, { eventId, txId }) =>
  paymentService.refreshAndGetTransaction(eventId, txId)
);

ipcMain.handle('payment:customer-confirm', (_event, { eventId, txId }) =>
  paymentService.customerConfirmPayment(eventId, txId)
);

ipcMain.handle('payment:admin-approve', (_event, { eventId, txId, pin, staffName }) =>
  paymentService.adminApprovePayment(eventId, txId, pin, staffName)
);

ipcMain.handle('payment:admin-reject', (_event, { eventId, txId, pin, reason }) =>
  paymentService.adminRejectPayment(eventId, txId, pin, reason)
);

ipcMain.handle('payment:verify-staff-pin', (_event, { eventId, pin }) => {
  const ev = loadEventFromDisk(eventId);
  if (!ev) return { ok: false, error: 'Event tidak ditemukan' };
  try {
    return { ok: paymentService.verifyStaffPin(ev, pin) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('session:can-start', (_event, payload) => paymentService.assertSessionUnlocked(payload));

ipcMain.handle('payment:list', (_event, eventId) => paymentService.listEventTransactions(eventId));

// IPC Handlers
ipcMain.handle('settings:get', () => settings);

ipcMain.handle('settings:save', (_event, patch) => {
  const prevHot = `${settings.cameraMode}:${settings.hotFolderPath}`;
  const prevTunnel = `${settings.publicQrEnabled}:${settings.cloudflareToken}:${settings.customPublicBaseUrl}`;
  const prevGw = settings.paymentGateway || {};
  // Ambil data Google SEBELUM settings ditimpa patch (patch dari form tidak berisi token)
  const prevDrive = { ...getDefaultSettings().googleDrive, ...(settings.googleDrive || {}) };
  settings = { ...settings, ...patch };
  // Secret webhook tidak pernah ditimpa dari UI
  settings.paymentGateway = { ...prevGw, ...(patch.paymentGateway || {}), danaNotifSecret: prevGw.danaNotifSecret };
  // Token Google hanya diubah lewat drive:connect / drive:disconnect, bukan dari form
  const pd = patch.googleDrive || {};
  const credsChanged =
    (pd.clientId !== undefined && pd.clientId !== prevDrive.clientId) ||
    (pd.clientSecret !== undefined && pd.clientSecret !== prevDrive.clientSecret);
  settings.googleDrive = {
    ...prevDrive,
    enabled: pd.enabled !== undefined ? Boolean(pd.enabled) : prevDrive.enabled,
    retentionDays: pd.retentionDays !== undefined ? Math.max(0, Number(pd.retentionDays) || 0) : prevDrive.retentionDays ?? 5,
    clientId: pd.clientId !== undefined ? pd.clientId : prevDrive.clientId,
    clientSecret: pd.clientSecret !== undefined ? pd.clientSecret : prevDrive.clientSecret,
    ...(credsChanged ? { refreshToken: '', email: '', rootFolderId: '' } : {}),
  };
  if (settings.outputDir) {
    fs.mkdirSync(settings.outputDir, { recursive: true });
  }
  persistSettings();
  const nextHot = `${settings.cameraMode}:${settings.hotFolderPath}`;
  if (prevHot !== nextHot) {
    startHotFolderWatcher();
  }
  const nextTunnel = `${settings.publicQrEnabled}:${settings.cloudflareToken}:${settings.customPublicBaseUrl}`;
  if (prevTunnel !== nextTunnel) {
    const srv = shareServer.getStatus(settings.preferredLanIp);
    tunnelManager.start({
      port: srv.port,
      enabled: Boolean(settings.publicQrEnabled),
      customToken: settings.cloudflareToken,
      customPublicBaseUrl: settings.customPublicBaseUrl,
    });
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setTitle(settings.brandName || 'Athelier Booth');
  }
  return settings;
});

ipcMain.handle('payment:list-all', () => paymentService.listAllTransactions());
ipcMain.handle('drive:status', () => driveService.getStatus());
ipcMain.handle('drive:connect', async () => {
  try {
    return { ok: true, status: await driveService.connect() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('drive:disconnect', () => {
  driveService.disconnect();
  return driveService.getStatus();
});

ipcMain.handle('qris:decode', (_event, dataUrl) => {
  try {
    const info = decodeQrisImage(dataUrl);
    return { ok: true, payload: info.payload, merchantName: info.merchantName, merchantCity: info.merchantCity, isStatic: info.isStatic };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('payment:dana-webhook-info', () => {
  const srv = shareServer.getStatus(settings.preferredLanIp);
  const ip = srv.chosenIp || '127.0.0.1';
  return {
    url: `http://${ip}:${srv.port}/api/payment/webhook/dana-notif`,
    secret: settings.paymentGateway?.danaNotifSecret || '',
  };
});

ipcMain.handle('dialog:choose-folder', async (_event, title) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: title || 'Pilih Folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('dialog:choose-image', async (_event, title) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: title || 'Pilih Gambar (PNG / JPG)',
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths[0]) return null;
  const filePath = result.filePaths[0];
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
  return {
    name: path.basename(filePath),
    dataUrl: `data:${ext};base64,${buf.toString('base64')}`,
  };
});

ipcMain.handle('shell:open-output', async () => {
  fs.mkdirSync(settings.outputDir, { recursive: true });
  await shell.openPath(settings.outputDir);
  return true;
});

ipcMain.handle('shell:open-external', async (_event, targetUrl) => {
  if (typeof targetUrl === 'string' && /^https?:\/\//i.test(targetUrl)) {
    await shell.openExternal(targetUrl);
    return true;
  }
  return false;
});

ipcMain.handle('server:info', () => ({
  ...shareServer.getStatus(settings.preferredLanIp),
  tunnel: tunnelManager.getInfo(),
  shareBaseUrl: getShareBaseUrl(),
}));

ipcMain.handle('qr:generate', async (_event, text) => {
  return QRCode.toDataURL(text, {
    margin: 2,
    width: 360,
    color: { dark: '#18181B', light: '#FFFFFF' },
  });
});

ipcMain.handle('session:save', async (_event, payload) => {
  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '-',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  const rand = Math.random().toString(36).slice(2, 6);
  const sessionId = payload.sessionId || `LB-${stamp}-${rand}`;
  const sessionDir = path.join(settings.outputDir, sessionId);
  fs.mkdirSync(sessionDir, { recursive: true });

  const stripBuf = decodeDataUrl(payload.stripPngDataUrl);
  if (!stripBuf) throw new Error('Data gambar PNG tidak valid');
  fs.writeFileSync(path.join(sessionDir, 'strip.png'), stripBuf);

  if (payload.liveGifDataUrl) {
    const liveBuf = decodeDataUrl(payload.liveGifDataUrl);
    if (liveBuf) fs.writeFileSync(path.join(sessionDir, 'live.gif'), liveBuf);
  }

  if (payload.slideshowGifDataUrl) {
    const slideBuf = decodeDataUrl(payload.slideshowGifDataUrl);
    if (slideBuf) fs.writeFileSync(path.join(sessionDir, 'slideshow.gif'), slideBuf);
  }

  if (payload.boomerangGifDataUrl) {
    const boomBuf = decodeDataUrl(payload.boomerangGifDataUrl);
    if (boomBuf) fs.writeFileSync(path.join(sessionDir, 'boomerang.gif'), boomBuf);
  }

  if (Array.isArray(payload.rawPhotos)) {
    payload.rawPhotos.forEach((rawUrl, i) => {
      const rawBuf = decodeDataUrl(rawUrl);
      if (rawBuf) {
        fs.writeFileSync(path.join(sessionDir, `raw-${i + 1}.png`), rawBuf);
      }
    });
  }

  const meta = {
    sessionId,
    createdAt: now.toISOString(),
    layout: payload.layout,
    frameId: payload.frameId,
    filterId: payload.filterId,
    caption: payload.caption || '',
    hasLiveGif: Boolean(payload.liveGifDataUrl),
    hasSlideshowGif: Boolean(payload.slideshowGifDataUrl),
    hasBoomerangGif: Boolean(payload.boomerangGifDataUrl),
  };
  fs.writeFileSync(path.join(sessionDir, 'meta.json'), JSON.stringify(meta, null, 2), 'utf-8');

  // Link Google Drive (folder per sesi, "siapa saja yang punya link"); fallback ke link lokal/tunnel
  let driveUrl = null;
  let driveNote = '';
  if (settings.googleDrive?.enabled === false) {
    driveNote = 'Google Drive dimatikan di Pengaturan';
  } else {
    const files = fs
      .readdirSync(sessionDir)
      .filter((f) => /\.(png|gif|jpe?g|mp4)$/i.test(f))
      .sort((a, b) => (a === 'strip.png' ? -1 : b === 'strip.png' ? 1 : a.localeCompare(b)));
    const r = await driveService.prepareSession({ sessionId, sessionDir, files });
    driveUrl = r.url;
    driveNote = r.url ? '' : r.reason || 'Gagal membuat folder Drive';
  }

  const shareUrl = driveUrl || `${getShareBaseUrl()}/share/${encodeURIComponent(sessionId)}`;
  const qrDataUrl = await QRCode.toDataURL(shareUrl, {
    margin: 2,
    width: 360,
    color: { dark: '#18181B', light: '#FFFFFF' },
  });

  return { sessionId, sessionDir, shareUrl, qrDataUrl, isDriveLink: Boolean(driveUrl), driveNote };
});

ipcMain.handle('session:list', () => {
  if (!fs.existsSync(settings.outputDir)) return [];
  const entries = fs.readdirSync(settings.outputDir, { withFileTypes: true });
  const sessions = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(settings.outputDir, entry.name);
    const stripPath = path.join(dir, 'strip.png');
    if (!fs.existsSync(stripPath)) continue;

    let meta = { sessionId: entry.name, createdAt: fs.statSync(stripPath).mtime.toISOString() };
    const metaPath = path.join(dir, 'meta.json');
    if (fs.existsSync(metaPath)) {
      try {
        meta = { ...meta, ...JSON.parse(fs.readFileSync(metaPath, 'utf-8')) };
      } catch (_) {}
    }
    const thumbDataUrl = `data:image/png;base64,${fs.readFileSync(stripPath).toString('base64')}`;
    const hasLiveGif = fs.existsSync(path.join(dir, 'live.gif'));
    const hasSlideshowGif = fs.existsSync(path.join(dir, 'slideshow.gif'));
    sessions.push({ ...meta, hasLiveGif, hasSlideshowGif, thumbDataUrl });
  }
  sessions.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  return sessions.slice(0, 40);
});

ipcMain.handle('session:detail', async (_event, sessionId) => {
  const safeId = path.basename(sessionId);
  const dir = path.join(settings.outputDir, safeId);
  const stripPath = path.join(dir, 'strip.png');
  if (!fs.existsSync(stripPath)) return null;

  const stripPngDataUrl = `data:image/png;base64,${fs.readFileSync(stripPath).toString('base64')}`;
  const livePath = path.join(dir, 'live.gif');
  const liveGifDataUrl = fs.existsSync(livePath)
    ? `data:image/gif;base64,${fs.readFileSync(livePath).toString('base64')}`
    : null;
  const slidePath = path.join(dir, 'slideshow.gif');
  const slideshowGifDataUrl = fs.existsSync(slidePath)
    ? `data:image/gif;base64,${fs.readFileSync(slidePath).toString('base64')}`
    : null;

  let driveUrl = null;
  try {
    driveUrl = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf-8')).driveUrl || null;
  } catch (_) {}
  const shareUrl = driveUrl || `${getShareBaseUrl()}/share/${encodeURIComponent(safeId)}`;
  const qrDataUrl = await QRCode.toDataURL(shareUrl, {
    margin: 2,
    width: 360,
    color: { dark: '#171513', light: '#FFFFFF' },
  });

  const boomPath = path.join(dir, 'boomerang.gif');
  const boomerangGifDataUrl = fs.existsSync(boomPath)
    ? `data:image/gif;base64,${fs.readFileSync(boomPath).toString('base64')}`
    : null;

  return { sessionId: safeId, stripPngDataUrl, liveGifDataUrl, slideshowGifDataUrl, boomerangGifDataUrl, shareUrl, qrDataUrl };
});

ipcMain.handle('session:delete', (_event, sessionId) => {
  const safeId = path.basename(sessionId);
  const dir = path.join(settings.outputDir, safeId);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    return true;
  }
  return false;
});

ipcMain.handle('printer:list', async () => {
  if (!mainWindow || mainWindow.isDestroyed()) return [];
  const printers = await mainWindow.webContents.getPrintersAsync();
  return printers.map((p) => ({
    name: p.name,
    displayName: p.displayName || p.name,
    isDefault: Boolean(p.isDefault),
  }));
});

async function executePrintWindow({ imageDataUrl, paperSize, printerName, silent, copies }) {
  if (!imageDataUrl) return { success: false, error: 'Gambar kosong' };

  const printWin = new BrowserWindow({
    show: false,
    webPreferences: { contextIsolation: true },
  });

  const tmpHtmlPath = path.join(app.getPath('temp'), `atelier-print-${Date.now()}.html`);
  try {
    const html = buildPrintHtml({ imageDataUrl, paperSize: paperSize || settings.paperSize });
    fs.writeFileSync(tmpHtmlPath, html, 'utf-8');
    await printWin.loadFile(tmpHtmlPath);
    await printWin.webContents.executeJavaScript(
      `new Promise(res => { const img = document.getElementById('print-img'); if (img.complete) res(); else { img.onload = res; img.onerror = res; } })`
    );

    const result = await new Promise((resolve) => {
      printWin.webContents.print(
        {
          silent: Boolean(silent),
          printBackground: true,
          deviceName: printerName || undefined,
          copies: Math.max(1, Math.min(10, Number(copies) || 1)),
          margins: { marginType: 'none' },
        },
        (success, failureReason) => {
          resolve({ success, error: failureReason || null });
        }
      );
    });
    return result;
  } finally {
    if (!printWin.isDestroyed()) printWin.close();
    try {
      if (fs.existsSync(tmpHtmlPath)) fs.unlinkSync(tmpHtmlPath);
    } catch (_) {}
  }
}

ipcMain.handle('printer:print-authorized', async (_event, payload) => {
  const { eventId, sessionTxId, extraTxId, kind, imageDataUrl, printerName, paperSize, silent } = payload || {};
  const auth = paymentService.authorizeAndConsumePrint({ eventId, sessionTxId, extraTxId, kind });
  const printRes = await executePrintWindow({
    imageDataUrl,
    paperSize: paperSize || auth.printSize || '4R',
    printerName,
    silent,
    copies: auth.copies,
  });
  return { ...printRes, ...auth };
});

ipcMain.handle('printer:print', async (_event, payload) => {
  return executePrintWindow({ ...payload, paperSize: payload?.paperSize || settings.paperSize });
});

ipcMain.handle('gif:encode', async (_event, { width, height, frames, delayMs }) => {
  if (!Array.isArray(frames) || frames.length === 0) {
    throw new Error('Tidak ada frame untuk GIF');
  }
  const gif = GIFEncoder();
  const delay = Number(delayMs) || 180;

  for (let i = 0; i < frames.length; i++) {
    const rgba = new Uint8Array(frames[i]);
    const palette = quantize(rgba, 256);
    const index = applyPalette(rgba, palette);
    gif.writeFrame(index, width, height, { palette, delay });
  }

  gif.finish();
  const bytes = Buffer.from(gif.bytes());
  return `data:image/gif;base64,${bytes.toString('base64')}`;
});

ipcMain.handle('window:fullscreen', (_event, flag) => {
  if (!mainWindow || mainWindow.isDestroyed()) return false;
  const next = typeof flag === 'boolean' ? flag : !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});
