(() => {
  const { POSE_PROMPTS, FILTERS, createSamplePortraitDataUrl } = window.BoothPresets;
  const $ = (id) => document.getElementById(id);
  const PENDING_TX_STORAGE_KEY = 'atelier_pending_session_tx';

  const state = {
    settings: null,
    events: [],
    editingEvent: null,
    activeEvent: null,
    currentScreen: 'welcome',
    cameraStream: null,
    printers: [],
    cameras: [],
    isShooting: false,
    activeSlotIdx: 0,
    pendingPhoto: null,
    pendingBursts: [],
    retakeRemaining: [],
    extraPrintQty: 1,
    includedPrintsRemaining: 0,
    sessionSecondsLeft: 0,
    sessionTimerHandle: null,
    autoIdleSecondsLeft: 0,
    autoIdleHandle: null,
    paymentPollHandle: null,
    extraPayPollHandle: null,
    pendingPinCheck: null,
    activeSessionTx: null,
    activeExtraTx: null,
    session: createFreshSession(),
  };

  function createFreshSession() {
    return {
      template: null,
      sessionTxId: null,
      filterId: 'korean_glow',
      brightness: 100,
      contrast: 100,
      slotPhotos: [],
      slotBursts: [],
      slotOffsets: [],
      stickers: [],
      boomerangFrames: [],
      boomerangGifDataUrl: null,
      boomerangSkipped: false,
      includeBoomerang: false,
      includeLivePhoto: true,
      includeSlideshowGif: true,
      resultPngDataUrl: null,
      liveGifDataUrl: null,
      slideshowGifDataUrl: null,
      shareUrl: '',
      qrDataUrl: '',
      savedSessionId: null,
    };
  }

  function formatEventDate(iso) {
    if (!iso) return '';
    const d = new Date(`${iso}T00:00:00`);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  }

  function formatRupiah(num) {
    return `Rp${(Number(num) || 0).toLocaleString('id-ID')}`;
  }

  function resolveTemplatePricingUI(eventObj, templateObj) {
    const pay = eventObj?.payment || {};
    const ss = eventObj?.sessionSettings || {};
    const defaults = {
      mode: 'default',
      sessionPrice: Math.max(0, Number(pay.sessionPrice ?? 20000)),
      includedPrints: Math.max(0, Number(pay.includedPrints ?? 1)),
      printSize: pay.defaultPrintSize || ss.paperSize || '4R',
      extraPrintPrice: Math.max(0, Number(pay.extraPrintPrice ?? 15000)),
    };
    const tp = templateObj?.pricing;
    if (tp && tp.mode === 'custom') {
      return {
        mode: 'custom',
        sessionPrice: Math.max(0, Number(tp.sessionPrice ?? defaults.sessionPrice)),
        includedPrints: Math.max(0, Number(tp.includedPrints ?? defaults.includedPrints)),
        printSize: tp.printSize || defaults.printSize,
        extraPrintPrice: Math.max(0, Number(tp.extraPrintPrice ?? defaults.extraPrintPrice)),
      };
    }
    return defaults;
  }

  function savePendingTxLock(eventId, templateId, txId) {
    try {
      localStorage.setItem(PENDING_TX_STORAGE_KEY, JSON.stringify({ eventId, templateId, txId }));
    } catch (_) {}
  }

  function clearPendingTxLock() {
    try {
      localStorage.removeItem(PENDING_TX_STORAGE_KEY);
    } catch (_) {}
  }

  function readPendingTxLock() {
    try {
      const raw = localStorage.getItem(PENDING_TX_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  // =========================================================
  // Screen & Timers
  // =========================================================
  function showScreen(name) {
    state.currentScreen = name;
    document.querySelectorAll('.screen').forEach((el) => el.classList.remove('active'));
    const target = $(`screen-${name}`);
    if (target) target.classList.add('active');

    document.body.classList.toggle('admin-mode', ADMIN_SCREENS.includes(name));
    if (!ADMIN_SCREENS.includes(name)) hideAdminPages();
    updateNavActive();

    const isCustomerFlow = ['customer-templates', 'payment', 'capture', 'edit'].includes(name);
    if (!isCustomerFlow) stopSessionTimer();
    if (name !== 'payment') stopPaymentPolling();

    if (name === 'welcome') refreshWelcomeSummary();
    if (name === 'events') renderEventsDashboard();
    if (name === 'capture') {
      startCamera();
      renderMiniSlotsRail();
      updatePoseGuide();
      updateCropGuide();
    } else {
      stopCamera();
    }
    if (name !== 'capture' && state.boomStep) endBoomerangStep();
    if (name === 'edit') {
      buildStickerPicker();
      renderEditStage();
    }
    if (name === 'result') startAutoIdleTimer();
    else stopAutoIdleTimer();
  }

  function getEventSessionCfg() {
    return (
      state.activeEvent?.sessionSettings || {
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
        paperSize: '4R',
      }
    );
  }

  function startSessionTimer() {
    stopSessionTimer();
    const total = Number(getEventSessionCfg().sessionTimerSeconds) || 0;
    const badge = $('session-timer-badge');
    if (total <= 0) {
      badge.classList.add('hidden');
      return;
    }
    state.sessionSecondsLeft = total;
    badge.classList.remove('hidden', 'warning');
    updateSessionTimerUI();

    state.sessionTimerHandle = setInterval(() => {
      state.sessionSecondsLeft -= 1;
      updateSessionTimerUI();
      if (state.sessionSecondsLeft <= 0) {
        stopSessionTimer();
        returnToCustomerEventWelcome();
      }
    }, 1000);
  }

  function stopSessionTimer() {
    if (state.sessionTimerHandle) {
      clearInterval(state.sessionTimerHandle);
      state.sessionTimerHandle = null;
    }
    $('session-timer-badge').classList.add('hidden');
  }

  function updateSessionTimerUI() {
    const s = Math.max(0, state.sessionSecondsLeft);
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    $('session-timer-text').textContent = `${mm}:${ss}`;
    $('session-timer-badge').classList.toggle('warning', s <= 20);
  }

  function startAutoIdleTimer() {
    stopAutoIdleTimer();
    const total = Number(getEventSessionCfg().autoIdleSeconds) || 0;
    const noteEl = $('auto-idle-note');
    if (total <= 0) {
      noteEl.textContent = 'Unduh hasil digital atau cetak foto Anda';
      return;
    }
    state.autoIdleSecondsLeft = total;
    noteEl.textContent = `Unduh hasil digital atau cetak · Kembali otomatis dalam ${state.autoIdleSecondsLeft} detik`;

    state.autoIdleHandle = setInterval(() => {
      state.autoIdleSecondsLeft -= 1;
      noteEl.textContent = `Unduh hasil digital atau cetak · Kembali otomatis dalam ${Math.max(0, state.autoIdleSecondsLeft)} detik`;
      if (state.autoIdleSecondsLeft <= 0) {
        stopAutoIdleTimer();
        returnToCustomerEventWelcome();
      }
    }, 1000);
  }

  function stopAutoIdleTimer() {
    if (state.autoIdleHandle) {
      clearInterval(state.autoIdleHandle);
      state.autoIdleHandle = null;
    }
  }

  function stopPaymentPolling() {
    if (state.paymentPollHandle) {
      clearInterval(state.paymentPollHandle);
      state.paymentPollHandle = null;
    }
  }

  function stopExtraPaymentPolling() {
    if (state.extraPayPollHandle) {
      clearInterval(state.extraPayPollHandle);
      state.extraPayPollHandle = null;
    }
  }

  // =========================================================
  // Init & Global Hardware Info
  // =========================================================
  async function init() {
    state.settings = await window.lumibooth.getSettings();
    state.events = await window.lumibooth.listEvents();
    applyBrandUI();
    buildEditControls();
    bindEvents();
    bindAdminSidebar();
    document.body.classList.add('admin-mode');
    updateNavActive();

    await refreshDevicesAndPrinters();
    await refreshWelcomeSummary();

    window.lumibooth.onTunnelStatus((info) => renderTunnelStatusChip(info));
    window.lumibooth.onHotFolderPhoto(({ dataUrl }) => {
      if (state.currentScreen !== 'capture') return;
      handleIncomingHotFolderPhoto(dataUrl);
    });

    // Restore locked pending transaction if app was refreshed/reopened before payment completed
    await restorePendingTransactionIfAny();
  }

  async function restorePendingTransactionIfAny() {
    const lock = readPendingTxLock();
    if (!lock || !lock.eventId || !lock.txId) return;
    try {
      const ev = await window.lumibooth.getEvent(lock.eventId);
      const tx = await window.lumibooth.getPaymentStatus({ eventId: lock.eventId, txId: lock.txId });
      if (!ev || !tx) {
        clearPendingTxLock();
        return;
      }
      if (tx.status === 'PENDING_PAYMENT' || tx.status === 'PENDING_VERIFICATION') {
        state.activeEvent = ev;
        const tpl = (ev.templates || []).find((t) => t.id === tx.templateId);
        if (!tpl) {
          clearPendingTxLock();
          return;
        }
        state.session = createFreshSession();
        state.session.template = JSON.parse(JSON.stringify(tpl));
        state.activeSessionTx = tx;
        renderPaymentScreenFromTx(tx);
        showScreen('payment');
      } else {
        clearPendingTxLock();
      }
    } catch (_) {
      clearPendingTxLock();
    }
  }

  const DEFAULT_LOGO = 'assets/logo.png';
  function applyBrandUI() {
    const name = state.settings.brandName || 'Athelier Booth';
    const logo = state.settings.brandLogoDataUrl || DEFAULT_LOGO;
    $('ui-brand-name').textContent = name;
    $('ui-brand-sub').textContent = state.settings.brandSubtitle || 'Photobooth acara & pernikahan';
    $('ui-brand-logo').src = logo;
    const custLogo = $('cust-brand-logo');
    if (custLogo) custLogo.src = state.settings.brandLogoDataUrl || 'assets/logo-mark.png';
    document.title = name;
  }

  // =========================================================
  // Shell admin: sidebar + halaman penuh (Laporan, Galeri, Pengaturan)
  // =========================================================
  const ADMIN_SCREENS = ['welcome', 'events', 'event-config'];
  const PAGE_MODALS = { report: 'modal-report', gallery: 'modal-gallery', settings: 'modal-settings' };

  function hideAdminPages() {
    Object.values(PAGE_MODALS).forEach((id) => $(id).classList.add('hidden'));
  }

  function updateNavActive() {
    let key = state.currentScreen === 'welcome' ? 'home' : 'events';
    Object.entries(PAGE_MODALS).forEach(([k, id]) => {
      if (!$(id).classList.contains('hidden')) key = k;
    });
    document.querySelectorAll('.side-nav [data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === key));
  }

  function bindAdminSidebar() {
    document.querySelectorAll('.side-nav [data-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nav = btn.dataset.nav;
        if (nav === 'home' || nav === 'events') {
          hideAdminPages();
          showScreen(nav === 'home' ? 'welcome' : 'events');
        } else if (nav === 'report') {
          hideAdminPages();
          openSalesReport();
        } else if (nav === 'gallery') {
          hideAdminPages();
          openGalleryModal();
        } else if (nav === 'settings') {
          requestGlobalAdmin(() => {
            hideAdminPages();
            openHardwareSettingsModal();
          });
        }
      });
    });
    const mo = new MutationObserver(updateNavActive);
    Object.values(PAGE_MODALS).forEach((id) => mo.observe($(id), { attributes: true, attributeFilter: ['class'] }));
  }

  async function renderHomeChecks() {
    const s = state.settings || {};
    const list = $('home-checks');
    if (!list) return;
    let drive = null;
    try {
      drive = await window.lumibooth.getDriveStatus();
    } catch (_) {}
    const hasQris = Boolean(s.paymentGateway?.qrisPayload) || (state.events || []).some((e) => e.payment?.qrisPayload || e.payment?.qrisImageDataUrl);
    const camOk = s.cameraMode === 'hotfolder' ? Boolean(s.hotFolderPath) : state.cameras.length > 0;
    const checks = [
      { ok: (state.events || []).length > 0, title: 'Event', ok_t: 'Sudah ada event untuk dijalankan.', no_t: 'Buat event pertama dari daftar event.' },
      { ok: camOk, title: 'Kamera', ok_t: 'Kamera terhubung dan siap.', no_t: 'Sambungkan kamera, lalu pilih di Pengaturan.' },
      { ok: hasQris, title: 'QRIS', ok_t: 'QRIS sudah di-upload.', no_t: 'Upload QRIS di Pengaturan supaya tamu bisa bayar.' },
      { ok: Boolean(drive?.connected), title: 'Google Drive', ok_t: drive?.email ? `Terhubung sebagai ${drive.email}.` : 'Terhubung.', no_t: 'Hubungkan supaya tamu dapat link foto.' },
      { ok: Boolean(s.adminPin), title: 'PIN admin', ok_t: 'Layar admin terkunci PIN.', no_t: 'Isi PIN admin supaya tamu tidak bisa masuk ke sini.' },
    ];
    list.innerHTML = checks
      .map((c) => `<li class="${c.ok ? 'ok' : 'todo'}"><i></i><div><strong>${c.title}</strong><span>${c.ok ? c.ok_t : c.no_t}</span></div></li>`)
      .join('');
  }

  async function renderHomeToday() {
    $('home-date').textContent = new Date().toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    try {
      const all = (await window.lumibooth.listAllPayments()) || [];
      const today = localDateKey(new Date());
      const paid = all.filter((t) => t.status === 'PAID' && localDateKey(t.verifiedAt || t.createdAt) === today);
      $('welcome-today-revenue').textContent = formatRupiah(paid.reduce((a, t) => a + (Number(t.amount) || 0), 0));
      $('welcome-today-sessions').textContent = String(paid.filter((t) => t.type === 'session').length);
    } catch (_) {}
  }

  async function refreshDevicesAndPrinters() {
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
        const all = await navigator.mediaDevices.enumerateDevices();
        state.cameras = all.filter((d) => d.kind === 'videoinput');
      }
    } catch (_) {
      state.cameras = [];
    }

    try {
      state.printers = await window.lumibooth.listPrinters();
    } catch (_) {
      state.printers = [];
    }
  }

  async function refreshWelcomeSummary() {
    state.events = await window.lumibooth.listEvents();
    $('welcome-event-count').textContent = String(state.events.length);

    const camChip = $('chip-camera');
    if (state.settings.cameraMode === 'hotfolder') {
      camChip.textContent = 'Kamera: DSLR Hot Folder';
    } else {
      const matched = state.cameras.find((c) => c.deviceId === state.settings.cameraId) || state.cameras[0];
      camChip.textContent = matched ? `Kamera: ${matched.label || 'USB / Webcam'}` : 'Kamera: Belum terdeteksi';
    }

    try {
      const srv = await window.lumibooth.getServerInfo();
      renderTunnelStatusChip(srv.tunnel);
    } catch (_) {}
    renderHomeToday();
    renderHomeChecks();
  }

  function renderTunnelStatusChip(info) {
    const netChip = $('chip-network');
    const setStatus = $('set-tunnel-status');
    let label = 'QR Mode: Wi-Fi Lokal';

    if (!state.settings?.publicQrEnabled) label = 'QR Mode: Wi-Fi Lokal';
    else if (info?.status === 'online' && info.publicUrl) label = 'QR Publik: Aktif (4G/5G Siap)';
    else if (info?.status === 'connecting') label = 'QR Publik: Menghubungkan...';
    else label = 'QR Mode: Offline (Wi-Fi Lokal)';

    if (netChip) netChip.textContent = label;
    if (setStatus) {
      setStatus.textContent = info?.publicUrl ? `Link Publik Aktif: ${info.publicUrl}` : `Status Tunnel: ${label}`;
    }
  }

  // =========================================================
  // 2. Event Management Dashboard
  // =========================================================
  async function renderEventsDashboard() {
    state.events = await window.lumibooth.listEvents();
    const query = ($('input-search-events').value || '').trim().toLowerCase();
    const filtered = state.events.filter(
      (ev) => (ev.name || '').toLowerCase().includes(query) || (ev.venue || '').toLowerCase().includes(query)
    );

    $('events-count-label').textContent = `${filtered.length} Event`;
    const grid = $('events-grid');
    grid.innerHTML = '';

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h3>Belum Ada Event</h3>
          <p>Klik "+ Buat Event Baru" untuk membuat event, mengatur harga QRIS/kasir, dan merancang template di Visual Template Designer.</p>
        </div>`;
      return;
    }

    filtered.forEach((ev) => {
      const tplCount = (ev.templates || []).length;
      const pay = ev.payment || {};
      const useQris = pay.useQris !== false;

      const card = document.createElement('div');
      card.className = 'event-card';
      card.innerHTML = `
        <div class="event-card-top">
          <div>
            <div class="event-card-title">${escapeHtml(ev.name)}</div>
            <div class="event-card-meta">${escapeHtml([formatEventDate(ev.eventDate), ev.venue].filter(Boolean).join(', '))}</div>
          </div>
          <span class="event-badge ${useQris ? '' : 'is-cash'}">${useQris ? 'QRIS' : 'Bayar di kasir'}</span>
        </div>
        <div class="event-stats-row">
          <div><span>Harga sesi</span><strong>${formatRupiah(pay.sessionPrice ?? 20000)}</strong></div>
          <div><span>Termasuk cetak</span><strong>${pay.includedPrints ?? 1} lbr ${escapeHtml(pay.defaultPrintSize || '4R')}</strong></div>
          <div><span>Template</span><strong>${tplCount}</strong></div>
        </div>
        <div class="event-card-actions">
          <button type="button" class="btn btn-accent btn-sm btn-launch">Jalankan booth</button>
          <button type="button" class="btn btn-outline btn-sm btn-config">Atur event</button>
          <span class="event-card-more">
            <button type="button" class="btn btn-ghost btn-sm btn-dup">Duplikat</button>
            <button type="button" class="btn btn-ghost btn-sm btn-del">Hapus</button>
          </span>
        </div>
      `;

      card.querySelector('.btn-launch').addEventListener('click', () => launchCustomerEvent(ev.id));
      card.querySelector('.btn-config').addEventListener('click', () => openEventConfig(ev.id));
      card.querySelector('.btn-dup').addEventListener('click', async () => {
        await window.lumibooth.duplicateEvent(ev.id);
        renderEventsDashboard();
      });
      card.querySelector('.btn-del').addEventListener('click', async () => {
        if (!confirm(`Hapus event "${ev.name}" beserta seluruh templatenya?`)) return;
        await window.lumibooth.deleteEvent(ev.id);
        renderEventsDashboard();
      });

      grid.appendChild(card);
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function createNewEventAndOpenConfig() {
    const newEvt = await window.lumibooth.saveEvent({
      name: `Event ${state.events.length + 1}`,
      subtitle: 'SPECIAL CELEBRATION',
      eventDate: new Date().toISOString().slice(0, 10),
    });
    await openEventConfig(newEvt.id);
  }

  // =========================================================
  // 3. Event Configuration Workspace
  // =========================================================
  async function openEventConfig(eventId, initialTab = 'general') {
    const ev = await window.lumibooth.getEvent(eventId);
    if (!ev) return;
    state.editingEvent = ev;
    await populateEventConfigUI();
    switchConfigTab(initialTab);
    showScreen('event-config');
    await loadEventTransactions();
  }

  function switchConfigTab(tabName) {
    document.querySelectorAll('.config-tab').forEach((b) =>
      b.classList.toggle('active', b.dataset.ctab === tabName)
    );
    document.querySelectorAll('.config-pane').forEach((p) =>
      p.classList.toggle('active', p.id === `cpane-${tabName}`)
    );
  }

  async function populateEventConfigUI() {
    const ev = state.editingEvent;
    if (!ev) return;

    $('config-event-heading').textContent = ev.name || 'Konfigurasi Event';
    $('config-event-sub').textContent = [formatEventDate(ev.eventDate), ev.venue].filter(Boolean).join(', ');

    $('cfg-name').value = ev.name || '';
    $('cfg-subtitle').value = ev.subtitle || '';
    $('cfg-date').value = ev.eventDate || '';
    $('cfg-venue').value = ev.venue || '';
    $('cfg-accent').value = ev.accentColor || '#d4a85f';
    $('cfg-accent-hex').textContent = ev.accentColor || '#d4a85f';
    $('cfg-description').value = ev.description || '';

    renderCfgStickerList();

    const hasCover = Boolean(ev.coverImageDataUrl);
    $('cfg-cover-preview-box').classList.toggle('hidden', !hasCover);
    $('btn-cfg-clear-cover').classList.toggle('hidden', !hasCover);
    if (hasCover) $('cfg-cover-preview-img').src = ev.coverImageDataUrl;

    const ss = ev.sessionSettings || {};
    $('cfg-countdown').value = String(ss.countdownSeconds ?? 3);
    $('cfg-max-retake').value = String(ss.maxRetake ?? 3);
    $('cfg-paper').value = ss.paperSize || '4R';
    $('cfg-session-timer').value = String(ss.sessionTimerSeconds ?? 300);
    $('cfg-auto-idle').value = String(ss.autoIdleSeconds ?? 60);
    $('cfg-mirror-preview').checked = ss.mirrorPreview !== false;
    $('cfg-mirror-save').checked = ss.mirrorSave !== false;
    $('cfg-flash').checked = ss.flashEnabled !== false;
    $('cfg-sound').checked = ss.soundEnabled !== false;
    $('cfg-live-photo').checked = ss.livePhotoEnabled !== false;
    $('cfg-slideshow-gif').checked = ss.slideshowGifEnabled !== false;
    $('cfg-boomerang').checked = ss.boomerangEnabled !== false;

    const pay = ev.payment || {};
    const useQris = pay.useQris !== false;
    $('cfg-pay-enabled').checked = useQris;
    $('cfg-qris-state-label').textContent = useQris ? 'ON' : 'OFF';
    $('cfg-session-price').value = String(pay.sessionPrice ?? 20000);
    $('cfg-included-prints').value = String(pay.includedPrints ?? 1);
    $('cfg-default-print-size').value = pay.defaultPrintSize || ss.paperSize || '4R';
    $('cfg-extra-price').value = String(pay.extraPrintPrice ?? 15000);
    $('cfg-pay-pin').value = pay.verificationPin && pay.verificationPin !== '1234' ? pay.verificationPin : '';
    $('cfg-pay-instructions').value = pay.instructions || '';

    const hasQris = Boolean(pay.qrisImageDataUrl);
    $('cfg-qris-preview-img').classList.toggle('hidden', !hasQris);
    $('cfg-qris-empty').classList.toggle('hidden', hasQris);
    $('btn-cfg-clear-qris').classList.toggle('hidden', !hasQris);
    if (hasQris) $('cfg-qris-preview-img').src = pay.qrisImageDataUrl;

    try {
      const gw = await window.lumibooth.getPaymentProviderInfo();
      $('cfg-provider-status-pill').textContent = `Provider Dynamic QRIS: ${gw.modeLabel}`;
    } catch (_) {}

    renderAdminTemplatesGrid();
  }

  function collectEventConfigFromUI() {
    const ev = state.editingEvent;
    if (!ev) return null;

    ev.name = $('cfg-name').value.trim() || 'Untitled Event';
    ev.subtitle = $('cfg-subtitle').value.trim() || 'SPECIAL CELEBRATION';
    ev.eventDate = $('cfg-date').value;
    ev.venue = $('cfg-venue').value.trim();
    ev.accentColor = $('cfg-accent').value;
    ev.description = $('cfg-description').value.trim();

    ev.sessionSettings = {
      countdownSeconds: Number($('cfg-countdown').value) || 3,
      maxRetake: Number($('cfg-max-retake').value),
      paperSize: $('cfg-paper').value || '4R',
      sessionTimerSeconds: Math.max(0, Number($('cfg-session-timer').value) || 0),
      autoIdleSeconds: Math.max(0, Number($('cfg-auto-idle').value) || 0),
      mirrorPreview: $('cfg-mirror-preview').checked,
      mirrorSave: $('cfg-mirror-save').checked,
      flashEnabled: $('cfg-flash').checked,
      soundEnabled: $('cfg-sound').checked,
      livePhotoEnabled: $('cfg-live-photo').checked,
      slideshowGifEnabled: $('cfg-slideshow-gif').checked,
      boomerangEnabled: $('cfg-boomerang').checked,
    };

    ev.payment = {
      ...ev.payment,
      useQris: $('cfg-pay-enabled').checked,
      sessionPrice: Math.max(1000, Number($('cfg-session-price').value) || 20000),
      includedPrints: Math.max(0, Number($('cfg-included-prints').value) || 0),
      defaultPrintSize: $('cfg-default-print-size').value || '4R',
      extraPrintPrice: Math.max(0, Number($('cfg-extra-price').value) || 0),
      verificationPin: $('cfg-pay-pin').value.trim(),
      instructions: $('cfg-pay-instructions').value.trim(),
    };

    return ev;
  }

  async function saveEditingEvent({ silentToast = false } = {}) {
    collectEventConfigFromUI();
    state.editingEvent = await window.lumibooth.saveEvent(state.editingEvent);
    $('config-event-heading').textContent = state.editingEvent.name;
    renderAdminTemplatesGrid();
    if (!silentToast) {
      const btn = $('btn-config-save');
      const prev = btn.textContent;
      btn.textContent = 'Tersimpan ✓';
      setTimeout(() => {
        btn.textContent = prev;
      }, 1500);
    }
    return state.editingEvent;
  }

  async function loadEventTransactions() {
    if (!state.editingEvent) return;
    const list = await window.lumibooth.listPayments(state.editingEvent.id);
    renderTransactionsIntoContainer($('cfg-tx-list'), state.editingEvent.id, list, false);
  }

  function renderTransactionsIntoContainer(container, eventId, list, askPinOnAction = true) {
    container.innerHTML = '';
    if (!list || list.length === 0) {
      container.innerHTML = '<div class="muted-empty">Belum ada transaksi tercatat pada event ini.</div>';
      return;
    }

    list.slice(0, 40).forEach((tx) => {
      const isPending = tx.status === 'PENDING_PAYMENT' || tx.status === 'PENDING_VERIFICATION';
      const row = document.createElement('div');
      row.className = 'tx-row-rich';
      row.innerHTML = `
        <code>${escapeHtml(tx.id)}</code>
        <div>
          <strong>${tx.type === 'extra_print' ? `Cetak Tambahan (${tx.quantity}x ${escapeHtml(tx.printSize)})` : `Sesi Foto (${escapeHtml(tx.templateName)})`}</strong>
          <div class="muted-note">${escapeHtml(tx.paymentMethod)} · ${new Date(tx.createdAt).toLocaleString('id-ID')}</div>
        </div>
        <strong>${formatRupiah(tx.amount)}</strong>
        <span class="tx-badge ${escapeHtml(tx.status)}">${escapeHtml(tx.status)}</span>
        <div class="tx-actions">
          ${isPending ? `<button type="button" class="btn btn-accent btn-sm btn-tx-approve">Setujui</button><button type="button" class="btn btn-danger btn-sm btn-tx-reject">Tolak</button>` : `<span class="muted-note">${escapeHtml(tx.verifiedBy || '')}</span>`}
        </div>
      `;

      const btnApprove = row.querySelector('.btn-tx-approve');
      const btnReject = row.querySelector('.btn-tx-reject');
      if (btnApprove) {
        btnApprove.addEventListener('click', () => {
          const run = async (pin) => {
            try {
              await window.lumibooth.adminApprovePayment({ eventId, txId: tx.id, pin, staffName: 'Staff/Admin' });
              await refreshAfterTxModeration(eventId);
            } catch (err) {
              alert(err.message);
            }
          };
          if (askPinOnAction) {
            promptStaffPin(eventId, 'Konfirmasi Persetujuan Pembayaran', run);
          } else {
            run($('cfg-pay-pin').value.trim());
          }
        });
      }
      if (btnReject) {
        btnReject.addEventListener('click', () => {
          const run = async (pin) => {
            try {
              await window.lumibooth.adminRejectPayment({ eventId, txId: tx.id, pin, reason: 'Ditolak petugas' });
              await refreshAfterTxModeration(eventId);
            } catch (err) {
              alert(err.message);
            }
          };
          if (askPinOnAction) {
            promptStaffPin(eventId, 'Konfirmasi Penolakan Pembayaran', run);
          } else {
            run($('cfg-pay-pin').value.trim());
          }
        });
      }

      container.appendChild(row);
    });
  }

  async function refreshAfterTxModeration(eventId) {
    if (state.editingEvent && state.editingEvent.id === eventId) {
      await loadEventTransactions();
    }
    if (!$('modal-staff-tx').classList.contains('hidden')) {
      const list = await window.lumibooth.listPayments(eventId);
      renderTransactionsIntoContainer($('staff-tx-list'), eventId, list, true);
    }
    if (state.activeSessionTx && state.activeSessionTx.eventId === eventId) {
      const updated = await window.lumibooth.getPaymentStatus({ eventId, txId: state.activeSessionTx.id });
      if (updated) {
        state.activeSessionTx = updated;
        if (state.currentScreen === 'payment') {
          renderPaymentScreenFromTx(updated);
          if (updated.status === 'PAID') {
            await unlockAndEnterPhotoSession(updated);
          }
        }
      }
    }
  }

  function renderAdminTemplatesGrid() {
    const grid = $('admin-templates-grid');
    grid.innerHTML = '';
    const templates = state.editingEvent?.templates || [];

    if (templates.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column: 1 / -1;">
          <h3>Belum Ada Template</h3>
          <p>Klik "+ Buat Template Baru" untuk membuka Visual Template Designer dan menyusun kotak foto serta harga template.</p>
        </div>`;
      return;
    }

    templates.forEach((tpl) => {
      const pricing = resolveTemplatePricingUI(state.editingEvent, tpl);
      const card = document.createElement('div');
      card.className = 'tpl-admin-card';
      const canvas = document.createElement('canvas');
      card.appendChild(canvas);

      const meta = document.createElement('div');
      meta.className = 'tpl-admin-meta';
      meta.innerHTML = `
        <strong>${escapeHtml(tpl.name)}</strong>
        <span>${tpl.canvasWidth}×${tpl.canvasHeight}px · ${window.BoothRenderer.getShotLayout(tpl).shotCount} Foto · ${escapeHtml(pricing.printSize)}</span>
        <span>Sesi ${formatRupiah(pricing.sessionPrice)} (${pricing.includedPrints}x cetak) · Extra ${formatRupiah(pricing.extraPrintPrice)} [${pricing.mode === 'custom' ? 'Custom' : 'Default'}]</span>
      `;
      card.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'tpl-admin-actions';
      actions.innerHTML = `
        <button type="button" class="btn btn-accent btn-sm btn-edit-tpl">Edit Desain</button>
        <button type="button" class="btn btn-outline btn-sm btn-prev-tpl">Preview</button>
        <button type="button" class="btn btn-ghost btn-sm btn-dup-tpl">Duplikat</button>
        <button type="button" class="btn btn-danger btn-sm btn-del-tpl">Hapus</button>
      `;

      actions.querySelector('.btn-edit-tpl').addEventListener('click', () => openTemplateInDesigner(tpl));
      actions.querySelector('.btn-prev-tpl').addEventListener('click', () => previewTemplateModal(tpl));
      actions.querySelector('.btn-dup-tpl').addEventListener('click', async () => {
        const copy = JSON.parse(JSON.stringify(tpl));
        copy.id = `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        copy.name = `${tpl.name} (Copy)`;
        state.editingEvent.templates.push(copy);
        await saveEditingEvent({ silentToast: true });
        renderAdminTemplatesGrid();
      });
      actions.querySelector('.btn-del-tpl').addEventListener('click', async () => {
        if (!confirm(`Hapus template "${tpl.name}"?`)) return;
        state.editingEvent.templates = state.editingEvent.templates.filter((t) => t.id !== tpl.id);
        await saveEditingEvent({ silentToast: true });
        renderAdminTemplatesGrid();
      });

      card.appendChild(actions);
      grid.appendChild(card);

      window.BoothRenderer.renderTemplateComposition(canvas, {
        template: tpl,
        scale: Math.min(0.28, 320 / Math.max(tpl.canvasWidth || 1200, tpl.canvasHeight || 1800)),
        showPlaceholderGuides: true,
      });
    });
  }

  async function previewTemplateModal(tpl) {
    const samples = Array.from({ length: window.BoothRenderer.getShotLayout(tpl).shotCount }, (_, i) => createSamplePortraitDataUrl(i));
    await window.BoothRenderer.renderTemplateComposition($('tpl-preview-canvas'), {
      template: tpl,
      slotDataUrls: samples,
      scale: Math.min(0.65, 900 / Math.max(tpl.canvasWidth || 1200, tpl.canvasHeight || 1800)),
      showPlaceholderGuides: true,
    });
    $('modal-tpl-preview').classList.remove('hidden');
  }

  function openTemplateInDesigner(tplOrNull) {
    collectEventConfigFromUI();
    const pay = state.editingEvent.payment || {};
    const eventDefaults = {
      sessionPrice: pay.sessionPrice ?? 20000,
      includedPrints: pay.includedPrints ?? 1,
      printSize: pay.defaultPrintSize || '4R',
      extraPrintPrice: pay.extraPrintPrice ?? 15000,
    };

    showScreen('designer');
    window.TemplateDesigner.open({
      template: tplOrNull,
      eventDefaults,
      onSave: async (savedTpl) => {
        const list = state.editingEvent.templates || [];
        const existingIdx = list.findIndex((t) => t.id === savedTpl.id);
        if (existingIdx >= 0) list[existingIdx] = savedTpl;
        else list.push(savedTpl);
        state.editingEvent.templates = list;
        await saveEditingEvent({ silentToast: true });
        await populateEventConfigUI();
        switchConfigTab('templates');
        showScreen('event-config');
      },
      onCancel: () => {
        switchConfigTab('templates');
        showScreen('event-config');
      },
    });
  }

  // =========================================================
  // 5 & 6. Customer Flow, Template Selection & Strict Payment Gate
  // =========================================================
  async function launchCustomerEvent(eventId) {
    const ev = await window.lumibooth.getEvent(eventId);
    if (!ev) return;
    state.activeEvent = ev;
    returnToCustomerEventWelcome();
  }

  function returnToCustomerEventWelcome() {
    if (!state.activeEvent) {
      showScreen('events');
      return;
    }
    stopSessionTimer();
    stopAutoIdleTimer();
    stopPaymentPolling();
    clearPendingTxLock();
    state.activeSessionTx = null;
    state.activeExtraTx = null;
    state.session = createFreshSession();

    const ev = state.activeEvent;
    $('cust-event-sub').textContent = ev.subtitle ? ev.subtitle.charAt(0).toUpperCase() + ev.subtitle.slice(1).toLowerCase() : 'Selamat datang';
    $('cust-event-name').textContent = ev.name || 'Photobooth Event';
    $('cust-event-meta').textContent = [formatEventDate(ev.eventDate), ev.venue].filter(Boolean).join(', ');

    const pay = ev.payment || {};
    const methodLabel = pay.useQris !== false ? 'bayar dengan QRIS' : 'bayar di kasir';
    $('cust-package-summary').textContent = `Mulai ${formatRupiah(pay.sessionPrice ?? 20000)}, ${methodLabel}`;

    const hasCover = Boolean(ev.coverImageDataUrl);
    $('cust-cover-wrap').classList.toggle('hidden', !hasCover);
    if (hasCover) $('cust-cover-img').src = ev.coverImageDataUrl;

    showScreen('customer-welcome');
  }

  function startCustomerFlowFromWelcome() {
    if (!state.activeEvent) return;
    clearPendingTxLock();
    state.activeSessionTx = null;
    state.activeExtraTx = null;
    state.session = createFreshSession();

    const ss = getEventSessionCfg();
    state.session.includeLivePhoto = ss.livePhotoEnabled !== false;
    state.session.includeSlideshowGif = ss.slideshowGifEnabled !== false;

    startSessionTimer();
    renderCustomerTemplateSelection();
    showScreen('customer-templates');
  }

  function renderCustomerTemplateSelection() {
    const ev = state.activeEvent;
    const templates = ev?.templates || [];
    $('cust-tpl-event-label').textContent = ev.name;
    const grid = $('cust-templates-grid');
    grid.innerHTML = '';

    $('btn-cust-tpl-next').disabled = true;
    $('cust-selected-tpl-info').textContent = 'Ketuk salah satu template untuk memilih.';

    if (templates.length === 0) {
      $('cust-no-templates').classList.remove('hidden');
      return;
    }
    $('cust-no-templates').classList.add('hidden');

    templates.forEach((tpl) => {
      const pricing = resolveTemplatePricingUI(ev, tpl);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `cust-tpl-card ${state.session.template?.id === tpl.id ? 'selected' : ''}`;
      card.dataset.tplId = tpl.id;

      const canvas = document.createElement('canvas');
      const title = document.createElement('strong');
      title.textContent = tpl.name;
      const sub = document.createElement('span');
      sub.textContent = `${formatRupiah(pricing.sessionPrice)}, ${window.BoothRenderer.getShotLayout(tpl).shotCount}x jepret`;
      const extraNote = document.createElement('span');
      extraNote.textContent = `Termasuk ${pricing.includedPrints} cetak ${pricing.printSize}. Cetak tambahan ${formatRupiah(pricing.extraPrintPrice)}/lbr`;

      const print = document.createElement('div');
      print.className = 'tpl-print';
      print.appendChild(canvas);
      card.appendChild(print);
      card.appendChild(title);
      card.appendChild(sub);
      card.appendChild(extraNote);

      card.addEventListener('click', () => {
        state.session.template = JSON.parse(JSON.stringify(tpl));
        grid.querySelectorAll('.cust-tpl-card').forEach((c) =>
          c.classList.toggle('selected', c.dataset.tplId === tpl.id)
        );
        $('cust-selected-tpl-info').textContent = `${tpl.name}, ${formatRupiah(pricing.sessionPrice)} termasuk ${pricing.includedPrints} cetak ${pricing.printSize}`;
        $('btn-cust-tpl-next').disabled = false;
      });

      grid.appendChild(card);

      window.BoothRenderer.renderTemplateComposition(canvas, {
        template: tpl,
        scale: Math.min(0.28, 320 / Math.max(tpl.canvasWidth || 1200, tpl.canvasHeight || 1800)),
        showPlaceholderGuides: true,
      });
    });
  }

  async function proceedAfterTemplateSelection() {
    const tpl = state.session.template;
    if (!tpl || !tpl.placeholders || tpl.placeholders.length === 0) {
      alert('Template ini belum memiliki kotak foto.');
      return;
    }

    const btn = $('btn-cust-tpl-next');
    btn.disabled = true;
    try {
      const tx = await window.lumibooth.createPayment({
        eventId: state.activeEvent.id,
        templateId: tpl.id,
        type: 'session',
      });
      state.activeSessionTx = tx;
      savePendingTxLock(state.activeEvent.id, tpl.id, tx.id);
      renderPaymentScreenFromTx(tx);
      showScreen('payment');
      startSessionPaymentPolling();
    } catch (err) {
      alert(err.message || 'Gagal membuat transaksi pembayaran');
    } finally {
      btn.disabled = false;
    }
  }

  function renderPaymentScreenFromTx(tx) {
    const ev = state.activeEvent;
    const tpl = state.session.template;

    $('pay-event-name').textContent = ev.name;
    $('pay-template-name').textContent = `Template: ${tpl.name} (${window.BoothRenderer.getShotLayout(tpl).shotCount} Foto)`;
    $('pay-tx-ref').textContent = tx.id;
    $('pay-total-amount').textContent = formatRupiah(tx.amount);
    $('pay-included-note').textContent = `Ukuran ${tx.printSize} · Termasuk ${tx.includedPrintsSnapshot}x cetak foto`;

    window.BoothRenderer.renderTemplateComposition($('pay-tpl-preview-canvas'), {
      template: tpl,
      scale: Math.min(0.28, 300 / Math.max(tpl.canvasWidth || 1200, tpl.canvasHeight || 1800)),
      showPlaceholderGuides: true,
    });

    const isQris = tx.paymentMethod === 'QRIS';
    $('pay-panel-qris').classList.toggle('hidden', !isQris);
    $('pay-panel-cash').classList.toggle('hidden', isQris);

    if (isQris) {
      $('pay-screen-title').textContent = 'Pembayaran QRIS';
      $('pay-instructions').textContent = ev.payment?.instructions || 'Scan kode QRIS lalu selesaikan pembayaran.';
      $('pay-qris-mode-badge').textContent =
        tx.provider === 'dana-notif' && tx.isDynamicQris
          ? 'Nominal sudah terisi, pembayaran dicek otomatis'
          : tx.isDynamicQris
            ? `DYNAMIC QRIS (${tx.provider.toUpperCase()})`
            : 'VERIFIKASI MANUAL (BELUM ADA GATEWAY DYNAMIC QRIS)';
      if (tx.uniqueCode) {
        $('pay-included-note').textContent += ` · Termasuk kode unik ${formatRupiah(tx.uniqueCode)}, bayar tepat sesuai nominal`;
      }

      const hasQr = Boolean(tx.qrDataUrl);
      $('pay-qris-img').classList.toggle('hidden', !hasQr);
      $('pay-qris-missing').classList.toggle('hidden', hasQr);
      if (hasQr) $('pay-qris-img').src = tx.qrDataUrl;

      $('pay-qris-expiry').textContent = tx.expiresAt
        ? `Berlaku hingga ${new Date(tx.expiresAt).toLocaleTimeString('id-ID')}`
        : '';

      const statusTextMap = {
        PENDING_PAYMENT: 'Menunggu pembayaran. Scan QRIS lalu bayar sesuai nominal.',
        PENDING_VERIFICATION: 'Konfirmasi terkirim. Tunggu petugas memeriksa pembayaran.',
        PAID: 'Pembayaran diterima. Sesi foto dibuka.',
        REJECTED: 'Pembayaran ditolak petugas. Hubungi petugas atau buat transaksi baru.',
        EXPIRED: 'Waktu bayar habis. Buat transaksi baru untuk mencoba lagi.',
      };
      $('pay-status-banner').textContent = statusTextMap[tx.status] || `Status: ${tx.status}`;

      const isTerminal = tx.status === 'EXPIRED' || tx.status === 'REJECTED';
      $('btn-customer-confirm-qris').classList.toggle('hidden', tx.status !== 'PENDING_PAYMENT');
      // Verifikasi petugas hanya tampil setelah customer menekan "Saya Sudah Bayar"
      $('btn-staff-verify-qris').classList.toggle('hidden', tx.status !== 'PENDING_VERIFICATION');
      $('btn-retry-expired-qris').classList.toggle('hidden', !isTerminal);
    } else {
      $('pay-screen-title').textContent = 'Pembayaran di Kasir';
      $('pay-instructions').textContent = 'Silakan bayar tunai langsung ke kasir. Sesi akan dibuka setelah kasir mengkonfirmasi pembayaran.';
      $('pay-cash-amount-hint').textContent = `Sebutkan kode ${tx.id} dan bayar sebesar ${formatRupiah(tx.amount)}`;
      $('pay-cash-status-banner').textContent =
        tx.status === 'REJECTED'
          ? 'Pembayaran ditolak petugas.'
          : 'Menunggu kasir mengonfirmasi pembayaran.';
    }
  }

  function startSessionPaymentPolling() {
    stopPaymentPolling();
    state.paymentPollHandle = setInterval(async () => {
      if (!state.activeSessionTx || state.currentScreen !== 'payment') return;
      try {
        const latest = await window.lumibooth.getPaymentStatus({
          eventId: state.activeEvent.id,
          txId: state.activeSessionTx.id,
        });
        if (!latest) return;
        const prev = state.activeSessionTx.status;
        state.activeSessionTx = latest;
        if (latest.status !== prev) {
          renderPaymentScreenFromTx(latest);
        }
        if (latest.status === 'PAID') {
          stopPaymentPolling();
          await unlockAndEnterPhotoSession(latest);
        } else if (latest.status === 'EXPIRED' || latest.status === 'REJECTED') {
          stopPaymentPolling();
        }
      } catch (_) {}
    }, 3000);
  }

  async function customerConfirmQris() {
    if (!state.activeSessionTx) return;
    try {
      const updated = await window.lumibooth.customerConfirmPayment({
        eventId: state.activeEvent.id,
        txId: state.activeSessionTx.id,
      });
      state.activeSessionTx = updated;
      renderPaymentScreenFromTx(updated);
    } catch (err) {
      alert(err.message);
    }
  }

  function promptStaffPin(eventId, title, onSuccessWithPin) {
    state.pendingPinCheck = {
      type: 'staff',
      eventId,
      onSuccess: onSuccessWithPin,
    };
    $('pin-modal-title').textContent = title || 'Verifikasi PIN Petugas';
    $('input-pin-verify').value = '';
    $('pin-error-msg').classList.add('hidden');
    $('modal-pin').classList.remove('hidden');
    $('input-pin-verify').focus();
  }

  function promptGlobalPin(onSuccess) {
    state.pendingPinCheck = {
      type: 'global',
      expected: state.settings.adminPin,
      onSuccess,
    };
    $('pin-modal-title').textContent = 'Verifikasi PIN Admin Global';
    $('input-pin-verify').value = '';
    $('pin-error-msg').classList.add('hidden');
    $('modal-pin').classList.remove('hidden');
    $('input-pin-verify').focus();
  }

  async function unlockAndEnterPhotoSession(tx) {
    const check = await window.lumibooth.canStartSession({
      eventId: state.activeEvent.id,
      templateId: state.session.template.id,
      transactionId: tx.id,
    });
    if (!check.allowed) {
      alert(check.reason || 'Pembayaran belum terverifikasi');
      return;
    }

    clearPendingTxLock();
    stopPaymentPolling();
    state.session.sessionTxId = tx.id;
    state.includedPrintsRemaining = Number(tx.includedPrintsSnapshot ?? 1);
    enterPhotoSessionScreen(true);
  }

  // =========================================================
  // 7. Photo Session Screen
  // =========================================================
  async function enterPhotoSessionScreen(resetPhotos = true) {
    // Enforce backend session unlock check before opening camera screen!
    const check = await window.lumibooth.canStartSession({
      eventId: state.activeEvent?.id,
      templateId: state.session.template?.id,
      transactionId: state.session.sessionTxId,
    });
    if (!check.allowed) {
      alert(check.reason || 'Sesi foto terkunci. Selesaikan & verifikasi pembayaran terlebih dahulu.');
      return;
    }

    const tpl = state.session.template;
    const count = window.BoothRenderer.getShotLayout(tpl).shotCount;
    const maxR = Number(getEventSessionCfg().maxRetake);

    if (resetPhotos || state.session.slotPhotos.length !== count) {
      state.session.slotPhotos = Array.from({ length: count }, () => null);
      state.session.slotBursts = Array.from({ length: count }, () => []);
      state.session.slotOffsets = Array.from({ length: count }, () => ({ x: 50, y: 50 }));
      state.retakeRemaining = Array.from({ length: count }, () => (isNaN(maxR) ? 3 : maxR));
      state.session.boomerangFrames = [];
      state.session.boomerangSkipped = false;
      state.session.includeBoomerang = false;
    }
    endBoomerangStep();
    $('mode-shutter').classList.remove('hidden');

    const firstEmpty = state.session.slotPhotos.findIndex((p) => !p);
    state.activeSlotIdx = firstEmpty !== -1 ? firstEmpty : 0;
    state.pendingPhoto = null;
    state.pendingBursts = [];
    $('review-still-img').classList.add('hidden');
    $('mode-retake').classList.add('hidden');
    $('mode-shutter').classList.remove('hidden');
    $('hud-template-label').textContent = tpl.name;
    buildCaptureFilterBar();

    showScreen('capture');
  }

  async function startCamera() {
    const video = $('camera-video');
    const errBox = $('camera-error-box');
    const hotImg = $('hotfolder-preview');
    errBox.classList.add('hidden');
    hotImg.classList.add('hidden');
    video.classList.remove('hidden');

    updateMirrorUI();

    if (state.cameraStream) {
      video.srcObject = state.cameraStream;
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showCameraError('Perangkat tidak mendukung akses kamera.');
      return;
    }

    try {
      const videoConstraints = state.settings.cameraId
        ? { deviceId: { exact: state.settings.cameraId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
        : { width: { ideal: 1920 }, height: { ideal: 1080 } };

      try {
        state.cameraStream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
      } catch (_) {
        state.cameraStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      video.srcObject = state.cameraStream;
      await refreshDevicesAndPrinters();
    } catch (_) {
      if (state.settings.cameraMode === 'hotfolder') {
        video.classList.add('hidden');
        hotImg.classList.remove('hidden');
      } else {
        showCameraError('Kamera / Capture Card belum terdeteksi. Periksa USB atau Hardware Setup.');
      }
    }
  }

  function stopCamera() {
    if (state.cameraStream) {
      state.cameraStream.getTracks().forEach((t) => t.stop());
      state.cameraStream = null;
    }
  }

  function showCameraError(msg) {
    $('camera-error-msg').textContent = msg;
    $('camera-error-box').classList.remove('hidden');
  }

  function updateMirrorUI() {
    const ss = getEventSessionCfg();
    const mirrored = ss.mirrorPreview !== false;
    $('camera-video').classList.toggle('mirrored', mirrored);
    $('btn-toggle-mirror').textContent = `Mirror: ${mirrored ? 'ON' : 'OFF'}`;
  }

  function updatePoseGuide() {
    const prompt = POSE_PROMPTS[state.activeSlotIdx % POSE_PROMPTS.length];
    $('pose-title').textContent = prompt.title;
    $('pose-hint').textContent = prompt.hint;
  }

  // Viewport kamera disesuaikan dengan rasio kotak foto yang aktif.
  // Video memakai object-fit: cover dengan titik tengah, sama seperti renderEngine
  // menaruh foto ke slot, jadi yang terlihat di kamera = yang masuk ke template.
  function updateCropGuide() {
    const tpl = state.session.template;
    if (!tpl || !tpl.placeholders.length) return;
    const { shotPrimaryPh } = window.BoothRenderer.getShotLayout(tpl);
    const ph = tpl.placeholders[shotPrimaryPh[state.activeSlotIdx] ?? 0] || tpl.placeholders[0];
    const slotRatio = state.boomStep ? BOOM_RATIO : (ph.width || 4) / (ph.height || 3);
    const guide = $('crop-guide');
    if (guide) guide.style.display = 'none';

    const inner = $('camera-video').parentElement;
    // Reset dulu supaya bisa mengukur ruang yang tersedia
    inner.style.flex = '';
    inner.style.width = '';
    inner.style.height = '';
    inner.style.alignSelf = '';
    const avail = inner.getBoundingClientRect();
    if (!avail.width || !avail.height) return;

    let w = avail.width;
    let h = w / slotRatio;
    if (h > avail.height) {
      h = avail.height;
      w = h * slotRatio;
    }
    inner.style.flex = '0 0 auto';
    inner.style.width = `${Math.floor(w)}px`;
    inner.style.height = `${Math.floor(h)}px`;
    inner.style.alignSelf = 'center';
  }

  function renderMiniSlotsRail() {
    const tpl = state.session.template;
    if (!tpl) return;
    const count = window.BoothRenderer.getShotLayout(tpl).shotCount;
    const rail = $('captured-slots');
    rail.innerHTML = '';

    for (let i = 0; i < count; i++) {
      const photo = state.session.slotPhotos[i];
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `mini-slot-item ${state.activeSlotIdx === i ? 'active' : ''}`;
      item.innerHTML = photo
        ? `<img src="${photo}" alt="Foto ${i + 1}" /><div class="slot-hover">Ulangi</div>`
        : `<span>0${i + 1}</span>`;

      item.addEventListener('click', () => {
        if (state.isShooting) return;
        state.activeSlotIdx = i;
        state.pendingPhoto = null;
        $('review-still-img').classList.add('hidden');
        $('mode-retake').classList.add('hidden');
        $('mode-shutter').classList.remove('hidden');
        updatePoseGuide();
        updateCropGuide();
        renderMiniSlotsRail();
      });

      rail.appendChild(item);
    }

    $('hud-shot-progress').textContent = `Foto ${state.activeSlotIdx + 1} dari ${count}`;
    $('shoot-btn-label').textContent =
      state.settings.cameraMode === 'hotfolder'
        ? 'Menunggu DSLR (atau Tekan Jepret)'
        : 'Tekan Tombol atau Spasi untuk Jepret';
  }

  function captureVideoFrame({ maxWidth = 1920, mirror = true } = {}) {
    const video = $('camera-video');
    if (!video || !video.videoWidth || !video.videoHeight) return null;

    const scale = Math.min(1, maxWidth / video.videoWidth);
    const w = Math.round(video.videoWidth * scale);
    const h = Math.round(video.videoHeight * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    if (mirror) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, w, h);
    return canvas.toDataURL('image/png');
  }

  function triggerFlashEffect() {
    if (!getEventSessionCfg().flashEnabled) return;
    const overlay = $('flash-overlay');
    overlay.classList.add('active');
    requestAnimationFrame(() => {
      setTimeout(() => overlay.classList.remove('active'), 40);
    });
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function triggerShot() {
    if (state.isShooting || state.boomStep) return;
    if (!$('mode-retake').classList.contains('hidden')) return;

    const ss = getEventSessionCfg();
    state.isShooting = true;
    $('btn-shoot-trigger').disabled = true;

    try {
      const overlay = $('countdown-overlay');
      const numEl = $('countdown-number');
      const labelEl = $('countdown-label');
      const total = Number(ss.countdownSeconds) || 3;
      overlay.classList.remove('hidden');

      const burstFrames = [];
      for (let sec = total; sec >= 1; sec--) {
        numEl.textContent = String(sec);
        labelEl.textContent = sec === 1 ? 'Senyum!' : `Foto ${state.activeSlotIdx + 1}`;
        if (ss.soundEnabled) window.BoothAudio.playBeep(sec === 1);

        if (sec <= 2) {
          for (let k = 0; k < 3; k++) {
            const bf = captureVideoFrame({ maxWidth: 640, mirror: ss.mirrorSave !== false });
            if (bf) burstFrames.push(bf);
            await sleep(320);
          }
        } else {
          await sleep(980);
        }
      }

      overlay.classList.add('hidden');
      triggerFlashEffect();
      if (ss.soundEnabled) window.BoothAudio.playShutter();

      const finalPhoto = captureVideoFrame({ maxWidth: 1920, mirror: ss.mirrorSave !== false });
      if (!finalPhoto) {
        showCameraError('Tidak dapat mengambil gambar dari kamera.');
        return;
      }

      burstFrames.push(finalPhoto);
      presentRetakeReview(finalPhoto, burstFrames.slice(-6));
    } finally {
      state.isShooting = false;
      $('btn-shoot-trigger').disabled = false;
    }
  }

  function handleIncomingHotFolderPhoto(dataUrl) {
    if (state.isShooting) return;
    if (!$('mode-retake').classList.contains('hidden')) return;
    triggerFlashEffect();
    if (getEventSessionCfg().soundEnabled) window.BoothAudio.playShutter();
    presentRetakeReview(dataUrl, [dataUrl]);
  }

  function presentRetakeReview(photoDataUrl, burstFrames) {
    state.pendingPhoto = photoDataUrl;
    state.pendingBursts = burstFrames;

    const reviewImg = $('review-still-img');
    reviewImg.src = photoDataUrl;
    reviewImg.classList.remove('hidden');

    const maxR = Number(getEventSessionCfg().maxRetake);
    const sisa = state.retakeRemaining[state.activeSlotIdx] ?? maxR;
    const btnRetake = $('btn-retake-shot');
    const infoEl = $('info-sisa-retake');

    if (maxR === 0) {
      infoEl.textContent = 'Ulangi tanpa batas';
      btnRetake.disabled = false;
    } else if (sisa <= 0) {
      infoEl.textContent = 'Batas ulangi habis';
      btnRetake.disabled = true;
    } else {
      infoEl.textContent = `Sisa ulangi: ${sisa} kali`;
      btnRetake.disabled = false;
    }

    $('mode-shutter').classList.add('hidden');
    $('mode-retake').classList.remove('hidden');
  }

  function handleRetakeCurrentShot() {
    const maxR = Number(getEventSessionCfg().maxRetake);
    if (maxR > 0) {
      if ((state.retakeRemaining[state.activeSlotIdx] ?? 0) <= 0) return;
      state.retakeRemaining[state.activeSlotIdx] -= 1;
    }
    state.pendingPhoto = null;
    state.pendingBursts = [];
    $('review-still-img').classList.add('hidden');
    $('mode-retake').classList.add('hidden');
    $('mode-shutter').classList.remove('hidden');
  }

  // =========================================================
  // Boomerang (rekam ~2 detik setelah semua foto, diputar maju-mundur)
  // =========================================================
  const BOOM_RATIO = 4 / 5;
  const BOOM_FRAMES = 20;
  const BOOM_INTERVAL_MS = 90;
  let boomPreviewTimer = null;
  let boomPendingFrames = [];

  function isBoomerangAvailable() {
    return getEventSessionCfg().boomerangEnabled !== false && state.settings.cameraMode !== 'hotfolder';
  }

  // Ambil frame video yang dipotong ke rasio tertentu (sama seperti preview object-fit: cover)
  function captureVideoFrameCropped({ ratio, maxWidth = 600, mirror = true }) {
    const video = $('camera-video');
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    let sw = vw;
    let sh = vw / ratio;
    if (sh > vh) {
      sh = vh;
      sw = vh * ratio;
    }
    const sx = (vw - sw) / 2;
    const sy = (vh - sh) / 2;
    const outW = Math.round(Math.min(maxWidth, sw));
    const outH = Math.round(outW / ratio);
    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (mirror) {
      ctx.translate(outW, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, outW, outH);
    return canvas.toDataURL('image/jpeg', 0.88);
  }

  function setBoomDock(stage) {
    // stage: 'ready' | 'recording' | 'review'
    $('mode-shutter').classList.add('hidden');
    $('mode-retake').classList.add('hidden');
    $('mode-boomerang').classList.remove('hidden');
    $('btn-boom-record').classList.toggle('hidden', stage !== 'ready');
    $('btn-boom-skip').classList.toggle('hidden', stage === 'recording');
    $('btn-boom-retake').classList.toggle('hidden', stage !== 'review');
    $('btn-boom-accept').classList.toggle('hidden', stage !== 'review');
    $('boom-title').textContent =
      stage === 'recording' ? 'Merekam... terus bergerak!' : stage === 'review' ? 'Cek Boomerang' : 'Bonus: Boomerang!';
    $('boom-sub').textContent =
      stage === 'review'
        ? 'Suka hasilnya? Gunakan, atau ulangi sekali lagi.'
        : 'Bergerak lucu selama 2 detik, hasilnya diputar bolak-balik.';
  }

  function stopBoomPreview() {
    clearInterval(boomPreviewTimer);
    boomPreviewTimer = null;
  }

  function startBoomerangStep() {
    state.boomStep = true;
    boomPendingFrames = [];
    stopBoomPreview();
    $('review-still-img').classList.add('hidden');
    $('pose-title').textContent = 'Boomerang';
    $('pose-hint').textContent = 'Lambaikan tangan, lompat, lempar confetti — gerakan kecil berulang paling bagus.';
    setBoomDock('ready');
    updateCropGuide();
  }

  function endBoomerangStep() {
    state.boomStep = false;
    stopBoomPreview();
    $('mode-boomerang').classList.add('hidden');
    $('review-still-img').classList.add('hidden');
  }

  async function recordBoomerang() {
    if (state.isShooting) return;
    const ss = getEventSessionCfg();
    state.isShooting = true;
    stopBoomPreview();
    $('review-still-img').classList.add('hidden');
    setBoomDock('recording');
    try {
      const overlay = $('countdown-overlay');
      overlay.classList.remove('hidden');
      for (let sec = 3; sec >= 1; sec--) {
        $('countdown-number').textContent = String(sec);
        $('countdown-label').textContent = sec === 1 ? 'Gerak!' : 'Boomerang';
        if (ss.soundEnabled) window.BoothAudio.playBeep(sec === 1);
        await sleep(900);
      }
      overlay.classList.add('hidden');

      const frames = [];
      for (let i = 0; i < BOOM_FRAMES; i++) {
        const f = captureVideoFrameCropped({ ratio: BOOM_RATIO, maxWidth: 600, mirror: ss.mirrorSave !== false });
        if (f) frames.push(f);
        await sleep(BOOM_INTERVAL_MS);
      }
      if (frames.length < 2) {
        showCameraError('Tidak dapat merekam boomerang dari kamera.');
        setBoomDock('ready');
        return;
      }
      boomPendingFrames = frames;

      // Putar preview bolak-balik
      const order = frames.map((_, i) => i).concat(frames.map((_, i) => i).reverse().slice(1, -1));
      const img = $('review-still-img');
      let k = 0;
      img.classList.remove('hidden');
      boomPreviewTimer = setInterval(() => {
        img.src = frames[order[k % order.length]];
        k += 1;
      }, 70);
      setBoomDock('review');
    } finally {
      state.isShooting = false;
    }
  }

  function acceptBoomerang() {
    state.session.boomerangFrames = boomPendingFrames.slice();
    state.session.includeBoomerang = true;
    endBoomerangStep();
    showScreen('edit');
  }

  function skipBoomerang() {
    state.session.boomerangSkipped = true;
    endBoomerangStep();
    showScreen('edit');
  }

  function handleAcceptCurrentShot() {
    if (!state.pendingPhoto) return;
    const count = window.BoothRenderer.getShotLayout(state.session.template).shotCount;
    state.session.slotPhotos[state.activeSlotIdx] = state.pendingPhoto;
    state.session.slotBursts[state.activeSlotIdx] = state.pendingBursts;
    if (!state.session.slotOffsets[state.activeSlotIdx]) {
      state.session.slotOffsets[state.activeSlotIdx] = { x: 50, y: 50 };
    }

    state.pendingPhoto = null;
    state.pendingBursts = [];
    $('review-still-img').classList.add('hidden');
    $('mode-retake').classList.add('hidden');

    const nextEmpty = state.session.slotPhotos.findIndex((p) => !p);
    const filledCount = state.session.slotPhotos.filter(Boolean).length;

    if (filledCount >= count) {
      if (isBoomerangAvailable() && !state.session.boomerangFrames.length && !state.session.boomerangSkipped) {
        startBoomerangStep();
        return;
      }
      showScreen('edit');
      return;
    }

    state.activeSlotIdx = nextEmpty !== -1 ? nextEmpty : Math.min(state.activeSlotIdx + 1, count - 1);
    $('mode-shutter').classList.remove('hidden');
    updatePoseGuide();
    updateCropGuide();
    renderMiniSlotsRail();
  }

  // =========================================================
  // 8. Preview & Adjustment Screen
  // =========================================================
  function buildEditControls() {
    buildStickerPicker();
    const filterGrid = $('edit-filter-grid');
    filterGrid.innerHTML = '';
    FILTERS.forEach((f) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `tone-btn ${state.session.filterId === f.id ? 'selected' : ''}`;
      btn.dataset.filterId = f.id;
      btn.innerHTML = `<span class="tone-swatch" style="background:${f.swatch};"></span><span>${f.name}</span>`;
      btn.addEventListener('click', () => {
        state.session.filterId = f.id;
        filterGrid.querySelectorAll('.tone-btn').forEach((b) =>
          b.classList.toggle('selected', b.dataset.filterId === f.id)
        );
        renderEditStage();
      });
      filterGrid.appendChild(btn);
    });
  }

  function getActiveFilter() {
    return FILTERS.find((f) => f.id === state.session.filterId) || FILTERS[0];
  }

  // Filter dipilih langsung di layar kamera: preview video ikut berubah secara live.
  function applyLiveFilterPreview() {
    const css = getActiveFilter().css || 'none';
    ['camera-video', 'hotfolder-preview', 'review-still-img'].forEach((id) => {
      const el = $(id);
      if (el) el.style.filter = css === 'none' ? '' : css;
    });
    $('capture-filter-bar')
      .querySelectorAll('.tone-btn')
      .forEach((b) => b.classList.toggle('selected', b.dataset.filterId === state.session.filterId));
  }

  function buildCaptureFilterBar() {
    const bar = $('capture-filter-bar');
    bar.innerHTML = '';
    FILTERS.forEach((f) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tone-btn';
      btn.dataset.filterId = f.id;
      btn.innerHTML = `<span class="tone-swatch" style="background:${f.swatch};"></span><span>${f.name}</span>`;
      btn.addEventListener('click', () => {
        state.session.filterId = f.id;
        applyLiveFilterPreview();
      });
      bar.appendChild(btn);
    });
    applyLiveFilterPreview();
  }

  async function renderEditStage() {
    const tpl = state.session.template;
    if (!tpl) return;
    $('chk-live-photo').checked = Boolean(state.session.includeLivePhoto);
    $('chk-slideshow-gif').checked = Boolean(state.session.includeSlideshowGif);
    $('row-chk-boomerang').classList.toggle('hidden', !state.session.boomerangFrames.length);
    $('chk-boomerang').checked = Boolean(state.session.includeBoomerang);
    $('edit-filter-grid').querySelectorAll('.tone-btn').forEach((b) =>
      b.classList.toggle('selected', b.dataset.filterId === state.session.filterId)
    );

    const previewScale = Math.min(0.6, 860 / Math.max(tpl.canvasWidth || 1200, tpl.canvasHeight || 1800));
    await window.BoothRenderer.renderTemplateComposition($('edit-canvas'), {
      template: tpl,
      filter: getActiveFilter(),
      brightness: state.session.brightness,
      contrast: state.session.contrast,
      slotDataUrls: state.session.slotPhotos,
      slotOffsets: state.session.slotOffsets,
      scale: previewScale,
    });

    renderSlotDndLayer();
    renderStickerLayer();
  }

  // =========================================================
  // Stiker (layar preview pelanggan)
  // =========================================================
  let selectedStickerUid = null;

  function getAvailableStickers() {
    const custom = (state.activeEvent?.stickers || []).map((s) => ({ ...s, custom: true }));
    return [...custom, ...window.BoothStickers.BUILTIN];
  }

  function renderCfgStickerList() {
    const list = $('cfg-sticker-list');
    list.innerHTML = '';
    (state.editingEvent?.stickers || []).forEach((s) => {
      const item = document.createElement('div');
      item.className = 'cfg-sticker-item';
      item.innerHTML = `<img alt="" /><button type="button" title="Hapus">×</button>`;
      item.querySelector('img').src = s.src;
      item.querySelector('button').addEventListener('click', () => {
        state.editingEvent.stickers = state.editingEvent.stickers.filter((x) => x.id !== s.id);
        renderCfgStickerList();
      });
      list.appendChild(item);
    });
  }

  function buildStickerPicker() {
    const picker = $('sticker-picker');
    picker.innerHTML = '';
    getAvailableStickers().forEach((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sticker-pick';
      btn.title = s.name || 'Stiker';
      btn.innerHTML = '<img alt="" draggable="false" />';
      btn.querySelector('img').src = s.src;
      btn.addEventListener('click', () => addSticker(s));
      picker.appendChild(btn);
    });
  }

  function addSticker(def) {
    const tpl = state.session.template;
    if (!tpl) return;
    const n = state.session.stickers.length;
    const sticker = {
      uid: `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      src: def.src,
      x: tpl.canvasWidth / 2 + ((n % 4) - 1.5) * tpl.canvasWidth * 0.06,
      y: tpl.canvasHeight / 2 + ((n % 4) - 1.5) * tpl.canvasHeight * 0.04,
      size: Math.round(Math.min(tpl.canvasWidth, tpl.canvasHeight) * 0.22),
      rotation: 0,
    };
    state.session.stickers.push(sticker);
    selectedStickerUid = sticker.uid;
    renderStickerLayer();
  }

  function deleteSelectedSticker() {
    if (!selectedStickerUid) return;
    state.session.stickers = state.session.stickers.filter((s) => s.uid !== selectedStickerUid);
    selectedStickerUid = null;
    renderStickerLayer();
  }

  function renderStickerLayer() {
    const layer = $('sticker-layer');
    const tpl = state.session.template;
    if (!layer || !tpl) return;
    layer.innerHTML = '';
    const cw = tpl.canvasWidth;
    const ch = tpl.canvasHeight;

    state.session.stickers.forEach((s) => {
      const el = document.createElement('div');
      el.className = `sticker-item ${s.uid === selectedStickerUid ? 'selected' : ''}`;
      el.innerHTML = `
        <img alt="" draggable="false" />
        <span class="stk-handle stk-rotate" data-act="rotate"></span>
        <span class="stk-handle stk-resize" data-act="resize"></span>
        <button type="button" class="stk-delete" data-act="delete" title="Hapus stiker">×</button>`;
      el.querySelector('img').src = s.src;

      const place = () => {
        el.style.left = `${(s.x / cw) * 100}%`;
        el.style.top = `${(s.y / ch) * 100}%`;
        el.style.width = `${(s.size / cw) * 100}%`;
        el.style.transform = `translate(-50%, -50%) rotate(${s.rotation || 0}deg)`;
      };
      place();

      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const act = e.target.dataset.act || 'move';
        if (act === 'delete') {
          selectedStickerUid = s.uid;
          deleteSelectedSticker();
          return;
        }
        if (selectedStickerUid !== s.uid) {
          selectedStickerUid = s.uid;
          layer.querySelectorAll('.sticker-item').forEach((n) => n.classList.remove('selected'));
          el.classList.add('selected');
        }

        const rect = layer.getBoundingClientRect();
        const pxPerUnit = rect.width / cw; // px layar per px template (horizontal)
        const pyPerUnit = rect.height / ch; // (vertikal)
        const centerX = rect.left + s.x * pxPerUnit;
        const centerY = rect.top + s.y * pyPerUnit;
        const start = { x: e.clientX, y: e.clientY, sx: s.x, sy: s.y, size: s.size, rot: s.rotation || 0 };
        const startDist = Math.hypot(e.clientX - centerX, e.clientY - centerY) || 1;
        const startAngle = Math.atan2(e.clientY - centerY, e.clientX - centerX);
        let raf = false;
        let last = null;

        const apply = () => {
          raf = false;
          if (!last) return;
          if (act === 'move') {
            s.x = Math.max(0, Math.min(cw, start.sx + (last.x - start.x) / pxPerUnit));
            s.y = Math.max(0, Math.min(ch, start.sy + (last.y - start.y) / pyPerUnit));
          } else if (act === 'resize') {
            const dist = Math.hypot(last.x - centerX, last.y - centerY);
            s.size = Math.max(cw * 0.05, Math.min(cw * 1.5, start.size * (dist / startDist)));
          } else if (act === 'rotate') {
            const ang = Math.atan2(last.y - centerY, last.x - centerX);
            let deg = start.rot + ((ang - startAngle) * 180) / Math.PI;
            if (Math.abs(deg % 90) < 4) deg = Math.round(deg / 90) * 90; // snap ke kelipatan 90°
            s.rotation = Math.round(deg * 10) / 10;
          }
          place();
        };

        const onMove = (ev) => {
          last = { x: ev.clientX, y: ev.clientY };
          if (!raf) {
            raf = true;
            requestAnimationFrame(apply);
          }
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          apply();
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      layer.appendChild(el);
    });
  }

  function renderSlotDndLayer() {
    const layer = $('slot-dnd-layer');
    layer.innerHTML = '';
    const tpl = state.session.template;
    if (!tpl) return;

    const { phShot, shotCount } = window.BoothRenderer.getShotLayout(tpl);
    tpl.placeholders.forEach((ph, phIdx) => {
      const idx = phShot[phIdx];
      const box = document.createElement('div');
      box.className = 'slot-drop-target';
      box.dataset.slotIdx = String(idx);
      box.style.left = `${(ph.x / tpl.canvasWidth) * 100}%`;
      box.style.top = `${(ph.y / tpl.canvasHeight) * 100}%`;
      box.style.width = `${(ph.width / tpl.canvasWidth) * 100}%`;
      box.style.height = `${(ph.height / tpl.canvasHeight) * 100}%`;
      box.style.transform = `rotate(${ph.rotation || 0}deg)`;

      box.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const origOffset = { ...(state.session.slotOffsets[idx] || { x: 50, y: 50 }) };
        let hoveredIdx = idx;

        const onMove = (ev) => {
          const elem = document.elementFromPoint(ev.clientX, ev.clientY);
          layer.querySelectorAll('.slot-drop-target').forEach((el) => el.classList.remove('drag-over'));
          if (elem && elem.classList.contains('slot-drop-target')) {
            const overIdx = Number(elem.dataset.slotIdx);
            hoveredIdx = overIdx;
            if (overIdx !== idx) {
              elem.classList.add('drag-over');
              return;
            }
          }
          const dxPct = ((ev.clientX - startX) / Math.max(40, box.clientWidth)) * 100;
          const dyPct = ((ev.clientY - startY) / Math.max(40, box.clientHeight)) * 100;
          state.session.slotOffsets[idx] = {
            x: Math.max(0, Math.min(100, origOffset.x - dxPct)),
            y: Math.max(0, Math.min(100, origOffset.y - dyPct)),
          };
          renderEditStageOnlyCanvas();
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          layer.querySelectorAll('.slot-drop-target').forEach((el) => el.classList.remove('drag-over'));

          if (hoveredIdx !== idx && hoveredIdx >= 0 && hoveredIdx < shotCount) {
            [state.session.slotPhotos[idx], state.session.slotPhotos[hoveredIdx]] = [
              state.session.slotPhotos[hoveredIdx],
              state.session.slotPhotos[idx],
            ];
            [state.session.slotBursts[idx], state.session.slotBursts[hoveredIdx]] = [
              state.session.slotBursts[hoveredIdx],
              state.session.slotBursts[idx],
            ];
            [state.session.slotOffsets[idx], state.session.slotOffsets[hoveredIdx]] = [
              state.session.slotOffsets[hoveredIdx],
              state.session.slotOffsets[idx],
            ];
            renderEditStage();
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      });

      layer.appendChild(box);
    });
  }

  let canvasRenderQueued = false;
  function renderEditStageOnlyCanvas() {
    if (canvasRenderQueued) return;
    canvasRenderQueued = true;
    requestAnimationFrame(async () => {
      canvasRenderQueued = false;
      const tpl = state.session.template;
      const previewScale = Math.min(0.6, 860 / Math.max(tpl.canvasWidth || 1200, tpl.canvasHeight || 1800));
      await window.BoothRenderer.renderTemplateComposition($('edit-canvas'), {
        template: tpl,
        filter: getActiveFilter(),
        brightness: state.session.brightness,
        contrast: state.session.contrast,
        slotDataUrls: state.session.slotPhotos,
        slotOffsets: state.session.slotOffsets,
        scale: previewScale,
      });
    });
  }

  // =========================================================
  // 9. Final Results, Dual GIF, Included & Additional Print Purchase
  // =========================================================
  async function finalizeAndExport() {
    const btn = $('btn-export-finish');
    btn.disabled = true;
    btn.textContent = 'Menyusun Komposisi...';

    try {
      const tpl = state.session.template;
      const exportCanvas = document.createElement('canvas');
      const commonOpts = {
        template: tpl,
        filter: getActiveFilter(),
        brightness: state.session.brightness,
        contrast: state.session.contrast,
        slotDataUrls: state.session.slotPhotos,
        slotOffsets: state.session.slotOffsets,
        slotBursts: state.session.slotBursts,
        stickers: state.session.stickers,
        accentColor: state.activeEvent?.accentColor || '#d4a85f',
        eventTitle: state.activeEvent?.name || '',
      };

      await window.BoothRenderer.renderTemplateComposition(exportCanvas, {
        ...commonOpts,
        scale: 1,
      });

      state.session.resultPngDataUrl = exportCanvas.toDataURL('image/png');
      state.session.liveGifDataUrl = null;
      state.session.slideshowGifDataUrl = null;
      state.session.boomerangGifDataUrl = null;
      state.extraPrintQty = 1;

      prepareResultShowcase();
      showScreen('result');

      const wantBoom = state.session.includeBoomerang && state.session.boomerangFrames.length > 1;
      const [liveGif, slideshowGif, boomGif] = await Promise.all([
        state.session.includeLivePhoto
          ? window.BoothRenderer.generateLivePhotoGifDataUrl(commonOpts).catch(() => null)
          : Promise.resolve(null),
        state.session.includeSlideshowGif
          ? window.BoothRenderer.generateSlideshowGifDataUrl(commonOpts).catch(() => null)
          : Promise.resolve(null),
        wantBoom
          ? window.BoothRenderer.generateBoomerangGifDataUrl({ ...commonOpts, frames: state.session.boomerangFrames }).catch(() => null)
          : Promise.resolve(null),
      ]);

      state.session.liveGifDataUrl = liveGif;
      state.session.slideshowGifDataUrl = slideshowGif;
      state.session.boomerangGifDataUrl = boomGif;
      updateResultAnimBoxes();

      const saved = await window.lumibooth.saveSession({
        sessionId: state.session.savedSessionId || undefined,
        layout: tpl.name,
        frameId: tpl.id,
        filterId: state.session.filterId,
        caption: state.activeEvent?.name || '',
        stripPngDataUrl: state.session.resultPngDataUrl,
        liveGifDataUrl: state.session.liveGifDataUrl,
        slideshowGifDataUrl: state.session.slideshowGifDataUrl,
        boomerangGifDataUrl: state.session.boomerangGifDataUrl,
        rawPhotos: state.session.slotPhotos,
      });

      state.session.savedSessionId = saved.sessionId;
      state.session.shareUrl = saved.shareUrl;
      state.session.qrDataUrl = saved.qrDataUrl;
      $('result-qr-img').src = saved.qrDataUrl;
      $('result-share-url').textContent = saved.driveNote
        ? `${saved.shareUrl}  (link lokal — ${saved.driveNote})`
        : saved.shareUrl;
    } finally {
      btn.disabled = false;
      btn.textContent = 'Simpan & Lihat Hasil Akhir';
    }
  }

  function prepareResultShowcase() {
    $('result-preview-png').src = state.session.resultPngDataUrl || '';
    $('result-qr-img').src = '';
    $('result-share-url').textContent = 'Menyiapkan QR Code...';
    $('input-wa-number').value = '';
    $('print-status').textContent = '';

    const wantLive = Boolean(state.session.includeLivePhoto);
    const wantSlide = Boolean(state.session.includeSlideshowGif);
    const wantBoom = Boolean(state.session.includeBoomerang && (state.session.boomerangFrames.length || state.session.boomerangGifDataUrl));
    const grid = $('result-grid-3');
    const animCol = $('result-anim-col');

    grid.classList.toggle('no-anim', !wantLive && !wantSlide && !wantBoom);
    animCol.classList.toggle('hidden', !wantLive && !wantSlide && !wantBoom);
    $('card-live-photo').classList.toggle('hidden', !wantLive);
    $('card-slideshow-gif').classList.toggle('hidden', !wantSlide);
    $('card-boomerang').classList.toggle('hidden', !wantBoom);
    $('result-preview-boomerang').classList.add('hidden');
    $('loading-boomerang').classList.remove('hidden');

    $('result-preview-live').classList.add('hidden');
    $('loading-live').classList.remove('hidden');
    $('result-preview-slideshow').classList.add('hidden');
    $('loading-slideshow').classList.remove('hidden');

    updateIncludedAndExtraPrintUI();
    populateResultPrinterSelect();
  }

  function updateResultAnimBoxes() {
    if (state.session.liveGifDataUrl) {
      $('result-preview-live').src = state.session.liveGifDataUrl;
      $('result-preview-live').classList.remove('hidden');
      $('loading-live').classList.add('hidden');
    }
    if (state.session.boomerangGifDataUrl) {
      $('result-preview-boomerang').src = state.session.boomerangGifDataUrl;
      $('result-preview-boomerang').classList.remove('hidden');
      $('loading-boomerang').classList.add('hidden');
    }
    if (state.session.slideshowGifDataUrl) {
      $('result-preview-slideshow').src = state.session.slideshowGifDataUrl;
      $('result-preview-slideshow').classList.remove('hidden');
      $('loading-slideshow').classList.add('hidden');
    }
  }

  function getActiveTemplatePricing() {
    return resolveTemplatePricingUI(state.activeEvent, state.session.template);
  }

  function updateIncludedAndExtraPrintUI() {
    const pricing = getActiveTemplatePricing();
    const left = Math.max(0, state.includedPrintsRemaining);

    $('included-print-block').classList.toggle('hidden', left <= 0);
    $('badge-included-left').textContent = `Sisa: ${left} Lembar (${pricing.printSize})`;
    $('btn-print-included').disabled = left <= 0;

    $('label-extra-unit-price').textContent = `${formatRupiah(pricing.extraPrintPrice)} / lbr ${pricing.printSize}`;
    $('label-print-qty').textContent = `${state.extraPrintQty} Lembar`;
    $('label-extra-total').textContent = formatRupiah(state.extraPrintQty * pricing.extraPrintPrice);
  }

  function populateResultPrinterSelect() {
    const sel = $('select-result-printer');
    sel.innerHTML = '<option value="">Printer Default</option>';
    state.printers.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = p.displayName;
      sel.appendChild(opt);
    });
    sel.value = state.settings.printerName || '';
    $('select-result-paper').value = getActiveTemplatePricing().printSize || '4R';
  }

  async function printIncludedPackage() {
    if (state.includedPrintsRemaining <= 0) return;
    if (!state.session.sessionTxId) {
      alert('Transaksi sesi tidak ditemukan.');
      return;
    }
    const statusEl = $('print-status');
    statusEl.textContent = 'Mengirim cetak paket ke printer...';
    try {
      const res = await window.lumibooth.printAuthorized({
        eventId: state.activeEvent.id,
        sessionTxId: state.session.sessionTxId,
        kind: 'included',
        imageDataUrl: state.session.resultPngDataUrl,
        printerName: $('select-result-printer').value,
        paperSize: $('select-result-paper').value,
        silent: state.settings.silentPrint,
      });
      state.includedPrintsRemaining = res.remainingIncluded ?? 0;
      updateIncludedAndExtraPrintUI();
      statusEl.textContent = res.success
        ? `Cetak paket (${res.printSize}) berhasil dikirim.`
        : `Gagal mencetak: ${res.error || 'Dibatalkan'}`;
    } catch (err) {
      statusEl.textContent = err.message;
    }
  }

  async function openExtraPrintPaymentModal() {
    const pricing = getActiveTemplatePricing();
    const total = state.extraPrintQty * pricing.extraPrintPrice;

    try {
      const tx = await window.lumibooth.createPayment({
        eventId: state.activeEvent.id,
        templateId: state.session.template.id,
        type: 'extra_print',
        quantity: state.extraPrintQty,
        sessionRef: state.session.savedSessionId || state.session.sessionTxId,
      });
      state.activeExtraTx = tx;
      renderExtraPrintModalFromTx(tx, pricing);
      $('modal-extra-pay').classList.remove('hidden');
      startExtraPrintPolling();
    } catch (err) {
      alert(err.message || `Gagal membuat transaksi cetak tambahan (${formatRupiah(total)})`);
    }
  }

  function renderExtraPrintModalFromTx(tx, pricing) {
    $('extra-pay-summary').textContent = `${tx.quantity} Lembar ${pricing.printSize} · ${formatRupiah(tx.amount)}`;
    $('extra-pay-tx-ref').textContent = tx.id;

    const isQris = tx.paymentMethod === 'QRIS';
    $('extra-qris-box').classList.toggle('hidden', !isQris);
    $('extra-cash-box').classList.toggle('hidden', isQris);
    $('btn-extra-customer-confirm').classList.toggle('hidden', !isQris || tx.status !== 'PENDING_PAYMENT');

    if (isQris) {
      const hasQr = Boolean(tx.qrDataUrl);
      $('extra-qris-img').classList.toggle('hidden', !hasQr);
      $('extra-qris-missing').classList.toggle('hidden', hasQr);
      if (hasQr) $('extra-qris-img').src = tx.qrDataUrl;
    } else {
      $('extra-cash-hint').textContent = `Sebutkan kode ${tx.id} dan bayar tunai ${formatRupiah(tx.amount)} ke kasir.`;
    }

    $('extra-pay-status').textContent = `Status: ${tx.status}`;
  }

  function startExtraPrintPolling() {
    stopExtraPaymentPolling();
    state.extraPayPollHandle = setInterval(async () => {
      if (!state.activeExtraTx || $('modal-extra-pay').classList.contains('hidden')) return;
      try {
        const latest = await window.lumibooth.getPaymentStatus({
          eventId: state.activeEvent.id,
          txId: state.activeExtraTx.id,
        });
        if (!latest) return;
        const prev = state.activeExtraTx.status;
        state.activeExtraTx = latest;
        if (latest.status !== prev) {
          renderExtraPrintModalFromTx(latest, getActiveTemplatePricing());
        }
        if (latest.status === 'PAID') {
          stopExtraPaymentPolling();
          await executeAuthorizedExtraPrint(latest);
        } else if (latest.status === 'EXPIRED' || latest.status === 'REJECTED') {
          stopExtraPaymentPolling();
        }
      } catch (_) {}
    }, 3000);
  }

  async function executeAuthorizedExtraPrint(tx) {
    $('modal-extra-pay').classList.add('hidden');
    stopExtraPaymentPolling();
    const statusEl = $('print-status');
    statusEl.textContent = `Mengirim ${tx.quantity} lembar (${tx.printSize}) ke printer...`;
    try {
      const res = await window.lumibooth.printAuthorized({
        eventId: state.activeEvent.id,
        extraTxId: tx.id,
        kind: 'extra',
        imageDataUrl: state.session.resultPngDataUrl,
        printerName: $('select-result-printer').value,
        paperSize: $('select-result-paper').value,
        silent: state.settings.silentPrint,
      });
      statusEl.textContent = res.success
        ? `Cetak tambahan ${res.copies} lembar (${res.printSize}) berhasil dikirim.`
        : `Gagal mencetak: ${res.error || 'Dibatalkan'}`;
    } catch (err) {
      statusEl.textContent = err.message;
    }
  }

  // =========================================================
  // Laporan Penjualan (panel admin)
  // =========================================================
  const report = { all: [], filtered: [] };

  function localDateKey(d) {
    const x = new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  }

  function setReportRange(range) {
    const to = new Date();
    let from = new Date();
    if (range === 'today') from = new Date();
    else if (range === 'all') from = new Date(2000, 0, 1);
    else from.setDate(to.getDate() - (Number(range) - 1));
    $('report-from').value = range === 'all' ? '' : localDateKey(from);
    $('report-to').value = localDateKey(to);
    document.querySelectorAll('#report-range-chips button').forEach((b) => b.classList.toggle('active', b.dataset.range === range));
    renderReport();
  }

  async function openSalesReport() {
    report.all = (await window.lumibooth.listAllPayments()) || [];
    const evSel = $('report-event');
    const names = new Map();
    report.all.forEach((t) => names.set(t.eventId, t.eventName || t.eventId));
    evSel.innerHTML = '<option value="">Semua event</option>';
    [...names.entries()].forEach(([id, name]) => {
      const o = document.createElement('option');
      o.value = id;
      o.textContent = name;
      evSel.appendChild(o);
    });
    $('modal-report').classList.remove('hidden');
    setReportRange('30');
  }

  function renderReport() {
    const from = $('report-from').value;
    const to = $('report-to').value;
    const evId = $('report-event').value;
    const inRange = (t) => {
      const key = localDateKey(t.verifiedAt || t.createdAt);
      return (!from || key >= from) && (!to || key <= to) && (!evId || t.eventId === evId);
    };
    const rows = report.all.filter(inRange).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const paid = rows.filter((t) => t.status === 'PAID');
    report.filtered = rows;

    const sum = (list) => list.reduce((a, t) => a + (Number(t.amount) || 0), 0);
    const sessions = paid.filter((t) => t.type === 'session');
    const extras = paid.filter((t) => t.type === 'extra_print');
    const extraSheets = extras.reduce((a, t) => a + (Number(t.quantity) || 0), 0);
    const qris = paid.filter((t) => t.paymentMethod === 'QRIS');
    const cash = paid.filter((t) => t.paymentMethod !== 'QRIS');
    const total = sum(paid);
    const pending = rows.filter((t) => t.status === 'PENDING_PAYMENT' || t.status === 'PENDING_VERIFICATION').length;

    const kpi = (label, value, sub) =>
      `<div class="report-kpi"><span>${label}</span><strong>${value}</strong>${sub ? `<em>${sub}</em>` : ''}</div>`;
    $('report-kpis').innerHTML = [
      kpi('Total pendapatan', formatRupiah(total), `${paid.length} transaksi lunas`),
      kpi('Sesi foto', String(sessions.length), formatRupiah(sum(sessions))),
      kpi('Cetak tambahan', `${extraSheets} lbr`, formatRupiah(sum(extras))),
      kpi('Rata-rata / sesi', sessions.length ? formatRupiah(Math.round(total / sessions.length)) : '—', 'termasuk cetak tambahan'),
      kpi('QRIS · Tunai', `${qris.length} · ${cash.length}`, `${formatRupiah(sum(qris))} · ${formatRupiah(sum(cash))}`),
      kpi('Belum selesai', String(pending), 'menunggu bayar / verifikasi'),
    ].join('');

    // Per hari
    const byDay = new Map();
    paid.forEach((t) => {
      const k = localDateKey(t.verifiedAt || t.createdAt);
      byDay.set(k, (byDay.get(k) || 0) + (Number(t.amount) || 0));
    });
    const days = [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(-31);
    const max = Math.max(1, ...days.map((d) => d[1]));
    $('report-bars').innerHTML = days.length
      ? days
          .map(([d, v]) => {
            const label = new Date(`${d}T00:00:00`).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' });
            return `<div class="report-bar-row" title="${d}: ${formatRupiah(v)}"><span>${label}</span><div class="report-bar"><i style="width:${(v / max) * 100}%"></i></div><b>${formatRupiah(v)}</b></div>`;
          })
          .join('')
      : '<p class="muted-empty">Belum ada transaksi lunas pada rentang ini.</p>';

    const group = (keyFn) => {
      const m = new Map();
      paid.forEach((t) => {
        const k = keyFn(t) || '—';
        const g = m.get(k) || { n: 0, v: 0 };
        g.n += t.type === 'session' ? 1 : 0;
        g.v += Number(t.amount) || 0;
        m.set(k, g);
      });
      return [...m.entries()].sort((a, b) => b[1].v - a[1].v);
    };
    const tbl = (rowsG, head) =>
      `<tr><th>${head}</th><th>Sesi</th><th>Pendapatan</th></tr>` +
      (rowsG.length
        ? rowsG.map(([k, g]) => `<tr><td>${escapeHtml(k)}</td><td>${g.n}</td><td>${formatRupiah(g.v)}</td></tr>`).join('')
        : '<tr><td colspan="3" class="muted-empty">—</td></tr>');
    $('report-by-template').innerHTML = tbl(group((t) => t.templateName), 'Template');
    $('report-by-event').innerHTML = tbl(group((t) => t.eventName), 'Event');

    const statusLabel = {
      PAID: 'Lunas',
      PENDING_PAYMENT: 'Menunggu bayar',
      PENDING_VERIFICATION: 'Menunggu verifikasi',
      REJECTED: 'Ditolak',
      EXPIRED: 'Kedaluwarsa',
    };
    $('report-tx-count').textContent = `${rows.length} transaksi`;
    $('report-tx').innerHTML =
      '<tr><th>Waktu</th><th>Event</th><th>Jenis</th><th>Metode</th><th>Nominal</th><th>Status</th></tr>' +
      rows
        .slice(0, 300)
        .map((t) => {
          const when = new Date(t.createdAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
          const jenis = t.type === 'extra_print' ? `Cetak +${t.quantity || 1}` : 'Sesi';
          return `<tr><td>${when}</td><td>${escapeHtml(t.eventName || '')}<small>${escapeHtml(t.templateName || '')}</small></td><td>${jenis}</td><td>${t.paymentMethod === 'QRIS' ? 'QRIS' : 'Tunai'}</td><td>${formatRupiah(t.amount)}</td><td><span class="report-status s-${String(t.status).toLowerCase()}">${statusLabel[t.status] || t.status}</span></td></tr>`;
        })
        .join('');
  }

  function exportReportCsv() {
    const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const head = ['waktu', 'id_transaksi', 'event', 'template', 'jenis', 'jumlah', 'metode', 'nominal', 'status', 'diverifikasi_oleh'];
    const lines = [head.join(',')].concat(
      report.filtered.map((t) =>
        [
          new Date(t.createdAt).toLocaleString('id-ID'),
          t.id,
          t.eventName,
          t.templateName,
          t.type === 'extra_print' ? 'cetak_tambahan' : 'sesi',
          t.quantity || 1,
          t.paymentMethod,
          t.amount,
          t.status,
          t.verifiedBy || '',
        ]
          .map(esc)
          .join(',')
      )
    );
    const csv = `﻿${lines.join('\r\n')}`;
    const url = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
    downloadDataUrl(url, `laporan-penjualan-${$('report-from').value || 'awal'}_${$('report-to').value}.csv`);
  }

  function downloadDataUrl(dataUrl, filename) {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  // =========================================================
  // Global Hardware Settings & Gallery Modals
  // =========================================================
  function requestGlobalAdmin(fn) {
    if (!state.settings.adminPin) {
      fn();
      return;
    }
    promptGlobalPin(fn);
  }

  async function openHardwareSettingsModal() {
    await refreshDevicesAndPrinters();
    const srv = await window.lumibooth.getServerInfo();
    const s = state.settings;
    const gw = s.paymentGateway || {};

    $('set-camera-mode').value = s.cameraMode || 'webcam';
    const camSel = $('set-camera-id');
    camSel.innerHTML = '<option value="">Otomatis (Kamera Utama)</option>';
    state.cameras.forEach((c, idx) => {
      const opt = document.createElement('option');
      opt.value = c.deviceId;
      opt.textContent = c.label || `Kamera ${idx + 1}`;
      camSel.appendChild(opt);
    });
    camSel.value = s.cameraId || '';
    $('set-hotfolder').value = s.hotFolderPath || '';

    const pSel = $('set-printer');
    pSel.innerHTML = '<option value="">Default Windows</option>';
    state.printers.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.name;
      opt.textContent = p.displayName;
      pSel.appendChild(opt);
    });
    pSel.value = s.printerName || '';
    $('set-admin-pin').value = s.adminPin || '';
    $('set-silent-print').checked = Boolean(s.silentPrint);
    $('set-public-qr').checked = Boolean(s.publicQrEnabled);
    $('set-cf-token').value = s.cloudflareToken || '';
    $('set-custom-public-url').value = s.customPublicBaseUrl || '';

    const ipSel = $('set-lan-ip');
    ipSel.innerHTML = '<option value="">Otomatis (Wi-Fi Utama)</option>';
    (srv.ips || []).forEach((item) => {
      const opt = document.createElement('option');
      opt.value = item.address;
      opt.textContent = `${item.address} (${item.name})`;
      ipSel.appendChild(opt);
    });
    ipSel.value = s.preferredLanIp || '';
    $('set-output-dir').value = s.outputDir || '';
    renderTunnelStatusChip(srv.tunnel);

    $('set-gw-provider').value = gw.provider || 'none';
    $('set-gw-prod').checked = Boolean(gw.isProduction);
    $('set-gw-midtrans-key').value = gw.midtransServerKey || '';
    $('set-gw-xendit-key').value = gw.xenditSecretKey || '';
    $('set-gw-xendit-token').value = gw.xenditWebhookToken || '';
    $('set-brand-name').value = s.brandName || 'Athelier Booth';
    $('set-brand-sub').value = s.brandSubtitle || '';
    $('set-brand-logo-preview').src = s.brandLogoDataUrl || DEFAULT_LOGO;
    const gd = s.googleDrive || {};
    $('set-drive-enabled').checked = gd.enabled !== false;
    $('set-drive-client-id').value = gd.clientId || '';
    $('set-drive-client-secret').value = gd.clientSecret || '';
    $('set-drive-retention').value = String(gd.retentionDays ?? 5);
    renderDriveStatus(await window.lumibooth.getDriveStatus());
    renderGlobalQrisStatus();
    try {
      const info = await window.lumibooth.getDanaWebhookInfo();
      $('set-dana-webhook-url').value = info.url;
      $('set-dana-webhook-secret').value = info.secret;
    } catch (_) {}
    syncGatewayFieldVisibility();

    $('modal-settings').classList.remove('hidden');
  }

  function renderGlobalQrisStatus() {
    const gw = state.settings.paymentGateway || {};
    const has = Boolean(gw.qrisPayload);
    $('set-qris-status').textContent = has
      ? `QRIS global aktif: ${gw.qrisMerchantName || 'merchant'}${gw.qrisMerchantCity ? ` (${gw.qrisMerchantCity})` : ''}`
      : 'Belum ada QRIS global. Event tanpa QRIS sendiri tidak bisa membuat QRIS bernominal.';
    $('btn-set-clear-qris').classList.toggle('hidden', !has);
  }

  function renderDriveStatus(st) {
    if (!st) return;
    const el = $('set-drive-status');
    let txt;
    if (st.connected) {
      txt = `Status: Terhubung${st.email ? ` sebagai ${st.email}` : ''}`;
      if (st.pending) txt += ` · ${st.pending} sesi menunggu upload`;
    } else if (st.configured) {
      txt = 'Status: Belum terhubung. Tekan "Hubungkan Google Drive" lalu login di browser.';
    } else {
      txt = 'Status: Isi Client ID & Client Secret dari Google Cloud Console terlebih dahulu.';
    }
    if (st.lastError) txt += ` · Error terakhir: ${st.lastError}`;
    el.textContent = txt;
    $('btn-drive-disconnect').classList.toggle('hidden', !st.connected);
    $('btn-drive-connect').textContent = st.connected ? 'Hubungkan Ulang' : 'Hubungkan Google Drive';
  }

  async function connectGoogleDrive() {
    const btn = $('btn-drive-connect');
    state.settings = await window.lumibooth.saveSettings({
      googleDrive: {
        enabled: $('set-drive-enabled').checked,
        clientId: $('set-drive-client-id').value.trim(),
        clientSecret: $('set-drive-client-secret').value.trim(),
      },
    });
    btn.disabled = true;
    $('set-drive-status').textContent = 'Status: Menunggu login Google di browser...';
    const res = await window.lumibooth.connectDrive();
    btn.disabled = false;
    if (!res.ok) alert(`Gagal menghubungkan Google Drive: ${res.error}`);
    renderDriveStatus(res.ok ? res.status : await window.lumibooth.getDriveStatus());
  }

  function syncGatewayFieldVisibility() {
    const pv = $('set-gw-provider').value;
    $('gw-midtrans-fields').classList.toggle('hidden', pv !== 'midtrans');
    $('gw-xendit-fields').classList.toggle('hidden', pv !== 'xendit');
    $('gw-dana-fields').classList.toggle('hidden', pv !== 'dana-notif');
  }

  async function saveHardwareSettings() {
    const patch = {
      cameraMode: $('set-camera-mode').value,
      cameraId: $('set-camera-id').value,
      hotFolderPath: $('set-hotfolder').value,
      printerName: $('set-printer').value,
      adminPin: $('set-admin-pin').value.trim(),
      silentPrint: $('set-silent-print').checked,
      publicQrEnabled: $('set-public-qr').checked,
      cloudflareToken: $('set-cf-token').value.trim(),
      customPublicBaseUrl: $('set-custom-public-url').value.trim(),
      preferredLanIp: $('set-lan-ip').value,
      outputDir: $('set-output-dir').value,
      brandName: $('set-brand-name').value.trim() || 'Athelier Booth',
      brandSubtitle: $('set-brand-sub').value.trim(),
      googleDrive: {
        enabled: $('set-drive-enabled').checked,
        clientId: $('set-drive-client-id').value.trim(),
        clientSecret: $('set-drive-client-secret').value.trim(),
        retentionDays: Number($('set-drive-retention').value) || 0,
      },
      paymentGateway: {
        provider: $('set-gw-provider').value,
        isProduction: $('set-gw-prod').checked,
        midtransServerKey: $('set-gw-midtrans-key').value.trim(),
        xenditSecretKey: $('set-gw-xendit-key').value.trim(),
        xenditWebhookToken: $('set-gw-xendit-token').value.trim(),
      },
    };

    state.settings = await window.lumibooth.saveSettings(patch);
    applyBrandUI();
    await refreshWelcomeSummary();
    $('modal-settings').classList.add('hidden');
  }

  async function openGalleryModal() {
    const grid = $('gallery-grid');
    grid.innerHTML = '<p>Memuat sesi tersimpan...</p>';
    $('modal-gallery').classList.remove('hidden');

    const sessions = await window.lumibooth.listSessions();
    if (!sessions.length) {
      grid.innerHTML = '<p class="muted-empty">Belum ada sesi foto tersimpan.</p>';
      return;
    }

    grid.innerHTML = '';
    sessions.forEach((item) => {
      const card = document.createElement('div');
      card.className = 'gallery-item';
      const dateLabel = new Date(item.createdAt).toLocaleString('id-ID');
      card.innerHTML = `
        <img src="${item.thumbDataUrl}" alt="${escapeHtml(item.sessionId)}" />
        <div class="gallery-item-meta">${dateLabel}</div>
        <div class="gallery-item-actions">
          <button type="button" class="btn btn-accent btn-sm full-width btn-open-session">QR &amp; Lihat</button>
          <button type="button" class="btn btn-danger btn-sm btn-del-session">Hapus</button>
        </div>
      `;

      card.querySelector('.btn-open-session').addEventListener('click', async () => {
        const detail = await window.lumibooth.getSessionDetail(item.sessionId);
        if (!detail) return;
        state.session.resultPngDataUrl = detail.stripPngDataUrl;
        state.session.liveGifDataUrl = detail.liveGifDataUrl;
        state.session.slideshowGifDataUrl = detail.slideshowGifDataUrl;
        state.session.includeLivePhoto = Boolean(detail.liveGifDataUrl);
        state.session.includeSlideshowGif = Boolean(detail.slideshowGifDataUrl);
        state.session.boomerangGifDataUrl = detail.boomerangGifDataUrl || null;
        state.session.includeBoomerang = Boolean(detail.boomerangGifDataUrl);
        state.session.shareUrl = detail.shareUrl;
        state.session.qrDataUrl = detail.qrDataUrl;
        state.session.savedSessionId = detail.sessionId;
        state.includedPrintsRemaining = 0;

        $('modal-gallery').classList.add('hidden');
        prepareResultShowcase();
        showScreen('result');
        updateResultAnimBoxes();
        $('result-qr-img').src = detail.qrDataUrl;
        $('result-share-url').textContent = detail.shareUrl;
      });

      card.querySelector('.btn-del-session').addEventListener('click', async () => {
        await window.lumibooth.deleteSession(item.sessionId);
        openGalleryModal();
      });

      grid.appendChild(card);
    });
  }

  // =========================================================
  // Event Bindings
  // =========================================================
  function bindEvents() {
    $('btn-enter-dashboard').addEventListener('click', () => showScreen('events'));
    $('btn-quick-create-event').addEventListener('click', createNewEventAndOpenConfig);
    $('btn-welcome-gallery').addEventListener('click', openGalleryModal);
    $('btn-welcome-hardware').addEventListener('click', () => requestGlobalAdmin(openHardwareSettingsModal));
    $('btn-fullscreen').addEventListener('click', () => window.lumibooth.toggleFullscreen());

    $('btn-events-welcome').addEventListener('click', () => showScreen('welcome'));
    $('btn-events-hardware').addEventListener('click', () => requestGlobalAdmin(openHardwareSettingsModal));
    $('btn-create-event').addEventListener('click', createNewEventAndOpenConfig);
    $('input-search-events').addEventListener('input', renderEventsDashboard);

    $('btn-config-back').addEventListener('click', () => showScreen('events'));
    $('btn-config-save').addEventListener('click', () => saveEditingEvent());
    $('btn-config-launch-booth').addEventListener('click', async () => {
      const saved = await saveEditingEvent({ silentToast: true });
      launchCustomerEvent(saved.id);
    });

    document.querySelectorAll('.config-tab').forEach((btn) => {
      btn.addEventListener('click', () => switchConfigTab(btn.dataset.ctab));
    });

    $('cfg-accent').addEventListener('input', (e) => {
      $('cfg-accent-hex').textContent = e.target.value;
    });
    $('cfg-pay-enabled').addEventListener('change', (e) => {
      $('cfg-qris-state-label').textContent = e.target.checked ? 'ON' : 'OFF';
    });

    // Klik area kosong di preview = batal pilih stiker; Delete/Backspace = hapus stiker terpilih
    $('edit-stage-wrap').addEventListener('pointerdown', (e) => {
      if (e.target.closest('.sticker-item')) return;
      if (selectedStickerUid) {
        selectedStickerUid = null;
        $('sticker-layer').querySelectorAll('.sticker-item').forEach((n) => n.classList.remove('selected'));
      }
    }, true);
    window.addEventListener('keydown', (e) => {
      if (state.currentScreen !== 'edit' || !selectedStickerUid) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedSticker();
      }
    });

    $('btn-cfg-add-sticker').addEventListener('click', async () => {
      const picked = await window.lumibooth.chooseImageFile('Pilih Stiker (PNG transparan)');
      if (!picked || !state.editingEvent) return;
      state.editingEvent.stickers = state.editingEvent.stickers || [];
      state.editingEvent.stickers.push({
        id: `stk-${Date.now().toString(36)}`,
        name: picked.name || 'Stiker',
        src: picked.dataUrl,
      });
      renderCfgStickerList();
    });

    $('btn-cfg-upload-cover').addEventListener('click', async () => {
      const picked = await window.lumibooth.chooseImageFile('Pilih Foto Cover Event');
      if (!picked || !state.editingEvent) return;
      state.editingEvent.coverImageDataUrl = picked.dataUrl;
      $('cfg-cover-preview-img').src = picked.dataUrl;
      $('cfg-cover-preview-box').classList.remove('hidden');
      $('btn-cfg-clear-cover').classList.remove('hidden');
    });
    $('btn-cfg-clear-cover').addEventListener('click', () => {
      if (!state.editingEvent) return;
      state.editingEvent.coverImageDataUrl = '';
      $('cfg-cover-preview-box').classList.add('hidden');
      $('btn-cfg-clear-cover').classList.add('hidden');
    });

    $('btn-cfg-upload-qris').addEventListener('click', async () => {
      const picked = await window.lumibooth.chooseImageFile('Pilih Gambar QRIS Pembayaran');
      if (!picked || !state.editingEvent) return;
      const decoded = await window.lumibooth.decodeQris(picked.dataUrl);
      if (!decoded.ok) {
        alert(`QRIS tidak bisa dibaca: ${decoded.error}`);
        return;
      }
      state.editingEvent.payment.qrisPayload = decoded.payload;
      alert(`QRIS terbaca: ${decoded.merchantName} (${decoded.merchantCity}). Nominal akan terisi otomatis saat transaksi.`);
      state.editingEvent.payment.qrisImageDataUrl = picked.dataUrl;
      $('cfg-qris-preview-img').src = picked.dataUrl;
      $('cfg-qris-preview-img').classList.remove('hidden');
      $('cfg-qris-empty').classList.add('hidden');
      $('btn-cfg-clear-qris').classList.remove('hidden');
    });
    $('btn-cfg-clear-qris').addEventListener('click', () => {
      if (!state.editingEvent) return;
      state.editingEvent.payment.qrisImageDataUrl = '';
      state.editingEvent.payment.qrisPayload = '';
      $('cfg-qris-preview-img').classList.add('hidden');
      $('cfg-qris-empty').classList.remove('hidden');
      $('btn-cfg-clear-qris').classList.add('hidden');
    });

    $('btn-refresh-tx').addEventListener('click', loadEventTransactions);
    $('btn-new-template').addEventListener('click', () => openTemplateInDesigner(null));

    // Customer flow
    $('customer-idle-stage').addEventListener('click', startCustomerFlowFromWelcome);
    $('btn-cust-tpl-back').addEventListener('click', returnToCustomerEventWelcome);
    $('btn-cust-goto-admin').addEventListener('click', () => showScreen('events'));
    $('btn-cust-tpl-next').addEventListener('click', proceedAfterTemplateSelection);

    $('btn-pay-back').addEventListener('click', () => {
      clearPendingTxLock();
      stopPaymentPolling();
      showScreen('customer-templates');
    });
    $('btn-customer-confirm-qris').addEventListener('click', customerConfirmQris);
    $('btn-retry-expired-qris').addEventListener('click', proceedAfterTemplateSelection);

    const openStaffVerificationPanel = () => {
      if (!state.activeEvent) return;
      promptStaffPin(state.activeEvent.id, 'Masuk Panel Verifikasi Petugas', async () => {
        const list = await window.lumibooth.listPayments(state.activeEvent.id);
        renderTransactionsIntoContainer($('staff-tx-list'), state.activeEvent.id, list, true);
        $('modal-staff-tx').classList.remove('hidden');
      });
    };
    $('btn-open-staff-tx').addEventListener('click', openStaffVerificationPanel);
    $('btn-close-staff-tx').addEventListener('click', () => $('modal-staff-tx').classList.add('hidden'));

    const approveActiveSessionByStaff = () => {
      if (!state.activeSessionTx || !state.activeEvent) return;
      promptStaffPin(state.activeEvent.id, 'Verifikasi Pembayaran Sesi (Petugas)', async (pin) => {
        try {
          const paidTx = await window.lumibooth.adminApprovePayment({
            eventId: state.activeEvent.id,
            txId: state.activeSessionTx.id,
            pin,
            staffName: 'Petugas Kasir',
          });
          state.activeSessionTx = paidTx;
          await unlockAndEnterPhotoSession(paidTx);
        } catch (err) {
          alert(err.message);
        }
      });
    };
    $('btn-staff-verify-qris').addEventListener('click', approveActiveSessionByStaff);
    $('btn-staff-confirm-cash').addEventListener('click', approveActiveSessionByStaff);

    // Secret Hold Corner in Customer Flow to Exit to Dashboard
    let holdTimer = null;
    const corner = $('secret-admin-corner');
    const exitToAdmin = () => {
      if (
        state.currentScreen.startsWith('customer') ||
        state.currentScreen === 'payment' ||
        state.currentScreen === 'capture' ||
        state.currentScreen === 'edit' ||
        state.currentScreen === 'result'
      ) {
        requestGlobalAdmin(() => showScreen('events'));
      }
    };
    corner.addEventListener('pointerdown', () => {
      holdTimer = setTimeout(exitToAdmin, 1800);
    });
    const clearHold = () => {
      if (holdTimer) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };
    corner.addEventListener('pointerup', clearHold);
    corner.addEventListener('pointerleave', clearHold);

    // Photo Session Capture
    $('btn-capture-back').addEventListener('click', () => showScreen('customer-templates'));
    $('btn-retry-camera').addEventListener('click', () => {
      stopCamera();
      startCamera();
    });
    $('btn-toggle-mirror').addEventListener('click', () => {
      if (!state.activeEvent) return;
      state.activeEvent.sessionSettings.mirrorPreview = !state.activeEvent.sessionSettings.mirrorPreview;
      updateMirrorUI();
    });
    $('btn-shoot-trigger').addEventListener('click', triggerShot);
    $('btn-retake-shot').addEventListener('click', handleRetakeCurrentShot);
    $('btn-accept-shot').addEventListener('click', handleAcceptCurrentShot);
    window.addEventListener('resize', () => {
      if (state.currentScreen === 'capture') updateCropGuide();
    });

    // Edit Screen (preserving captured photos on Back!)
    $('slider-brightness').addEventListener('input', (e) => {
      state.session.brightness = Number(e.target.value);
      $('val-brightness').textContent = `${state.session.brightness}%`;
      renderEditStageOnlyCanvas();
    });
    $('slider-contrast').addEventListener('input', (e) => {
      state.session.contrast = Number(e.target.value);
      $('val-contrast').textContent = `${state.session.contrast}%`;
      renderEditStageOnlyCanvas();
    });
    $('chk-live-photo').addEventListener('change', (e) => {
      state.session.includeLivePhoto = e.target.checked;
    });
    $('chk-slideshow-gif').addEventListener('change', (e) => {
      state.session.includeSlideshowGif = e.target.checked;
    });
    $('btn-edit-back').addEventListener('click', () => enterPhotoSessionScreen(false));
    $('btn-export-finish').addEventListener('click', finalizeAndExport);

    // Result Screen & Extra Prints
    $('btn-result-edit').addEventListener('click', () => showScreen('edit'));
    $('btn-new-session').addEventListener('click', startCustomerFlowFromWelcome);
    $('btn-finish-session').addEventListener('click', returnToCustomerEventWelcome);

    $('btn-download-png').addEventListener('click', () =>
      downloadDataUrl(state.session.resultPngDataUrl, `${state.session.savedSessionId || 'photo'}.png`)
    );
    $('btn-download-live').addEventListener('click', () =>
      downloadDataUrl(state.session.liveGifDataUrl, `${state.session.savedSessionId || 'live'}-live.gif`)
    );
    $('btn-download-boomerang').addEventListener('click', () =>
      downloadDataUrl(state.session.boomerangGifDataUrl, `${state.session.savedSessionId || 'boomerang'}-boomerang.gif`)
    );
    $('btn-boom-record').addEventListener('click', recordBoomerang);
    $('btn-boom-retake').addEventListener('click', recordBoomerang);
    $('btn-boom-accept').addEventListener('click', acceptBoomerang);
    $('btn-boom-skip').addEventListener('click', skipBoomerang);
    $('chk-boomerang').addEventListener('change', (e) => {
      state.session.includeBoomerang = e.target.checked;
    });
    $('btn-download-slideshow').addEventListener('click', () =>
      downloadDataUrl(state.session.slideshowGifDataUrl, `${state.session.savedSessionId || 'animasi'}-slideshow.gif`)
    );
    $('btn-open-folder').addEventListener('click', () => window.lumibooth.openOutputFolder());

    $('btn-print-included').addEventListener('click', printIncludedPackage);
    $('btn-qty-minus').addEventListener('click', () => {
      state.extraPrintQty = Math.max(1, state.extraPrintQty - 1);
      updateIncludedAndExtraPrintUI();
    });
    $('btn-qty-plus').addEventListener('click', () => {
      state.extraPrintQty = Math.min(10, state.extraPrintQty + 1);
      updateIncludedAndExtraPrintUI();
    });
    $('btn-buy-extra-print').addEventListener('click', openExtraPrintPaymentModal);
    $('btn-close-extra-pay').addEventListener('click', () => {
      stopExtraPaymentPolling();
      $('modal-extra-pay').classList.add('hidden');
    });
    $('btn-extra-customer-confirm').addEventListener('click', async () => {
      if (!state.activeExtraTx) return;
      try {
        const updated = await window.lumibooth.customerConfirmPayment({
          eventId: state.activeEvent.id,
          txId: state.activeExtraTx.id,
        });
        state.activeExtraTx = updated;
        renderExtraPrintModalFromTx(updated, getActiveTemplatePricing());
      } catch (err) {
        alert(err.message);
      }
    });
    $('btn-confirm-extra-pay').addEventListener('click', () => {
      if (!state.activeExtraTx || !state.activeEvent) return;
      promptStaffPin(state.activeEvent.id, 'Verifikasi Pembayaran Cetak Tambahan', async (pin) => {
        try {
          const paidTx = await window.lumibooth.adminApprovePayment({
            eventId: state.activeEvent.id,
            txId: state.activeExtraTx.id,
            pin,
            staffName: 'Petugas Kasir',
          });
          state.activeExtraTx = paidTx;
          await executeAuthorizedExtraPrint(paidTx);
        } catch (err) {
          alert(err.message);
        }
      });
    });

    // Virtual Numpad & WhatsApp
    $('input-wa-number').addEventListener('click', () => {
      $('numpad-display').textContent = $('input-wa-number').value || '08';
      $('numpad-backdrop').classList.remove('hidden');
    });
    document.querySelectorAll('.numpad-grid button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.key;
        let current = $('numpad-display').textContent;
        if (key === 'DEL') current = current.slice(0, -1);
        else if (key === 'OK') {
          $('input-wa-number').value = current;
          $('numpad-backdrop').classList.add('hidden');
          return;
        } else if (current.length < 15) current += key;
        $('numpad-display').textContent = current;
      });
    });
    $('btn-send-wa').addEventListener('click', async () => {
      let phone = $('input-wa-number').value.replace(/\D/g, '');
      if (phone.length < 9) {
        $('numpad-display').textContent = $('input-wa-number').value || '08';
        $('numpad-backdrop').classList.remove('hidden');
        return;
      }
      if (phone.startsWith('0')) phone = `62${phone.slice(1)}`;
      const msg = (state.settings.waMessageTemplate || 'Unduh foto kamu di: {link}').replace(
        '{link}',
        state.session.shareUrl || ''
      );
      await window.lumibooth.openExternalUrl(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`);
    });

    // PIN Verification Modal
    $('btn-close-pin').addEventListener('click', () => {
      state.pendingPinCheck = null;
      $('modal-pin').classList.add('hidden');
    });
    $('btn-submit-pin').addEventListener('click', async () => {
      const check = state.pendingPinCheck;
      if (!check) return;
      const entered = $('input-pin-verify').value;

      if (check.type === 'staff') {
        const res = await window.lumibooth.verifyStaffPin({ eventId: check.eventId, pin: entered });
        if (!res || !res.ok) {
          const msgEl = $('pin-error-msg');
          if (!msgEl.dataset.defaultText) msgEl.dataset.defaultText = msgEl.textContent;
          msgEl.textContent = res?.error || msgEl.dataset.defaultText;
          msgEl.classList.remove('hidden');
          return;
        }
        state.pendingPinCheck = null;
        $('modal-pin').classList.add('hidden');
        check.onSuccess(entered);
      } else {
        if (entered !== check.expected) {
          $('pin-error-msg').classList.remove('hidden');
          return;
        }
        state.pendingPinCheck = null;
        $('modal-pin').classList.add('hidden');
        check.onSuccess();
      }
    });

    // Hardware & Gateway Setup
    $('btn-close-settings').addEventListener('click', () => $('modal-settings').classList.add('hidden'));
    $('btn-cancel-settings').addEventListener('click', () => $('modal-settings').classList.add('hidden'));
    $('btn-save-settings').addEventListener('click', saveHardwareSettings);
    $('btn-refresh-cameras').addEventListener('click', openHardwareSettingsModal);
    $('set-gw-provider').addEventListener('change', syncGatewayFieldVisibility);
    $('btn-drive-connect').addEventListener('click', connectGoogleDrive);
    $('btn-brand-logo').addEventListener('click', async () => {
      const picked = await window.lumibooth.chooseImageFile('Pilih logo (PNG persegi, latar transparan)');
      if (!picked) return;
      state.settings = await window.lumibooth.saveSettings({ brandLogoDataUrl: picked.dataUrl });
      $('set-brand-logo-preview').src = picked.dataUrl;
      applyBrandUI();
    });
    $('btn-brand-logo-reset').addEventListener('click', async () => {
      state.settings = await window.lumibooth.saveSettings({ brandLogoDataUrl: '' });
      $('set-brand-logo-preview').src = DEFAULT_LOGO;
      applyBrandUI();
    });
    $('btn-events-report').addEventListener('click', openSalesReport);
    $('btn-close-report').addEventListener('click', () => $('modal-report').classList.add('hidden'));
    $('btn-report-csv').addEventListener('click', exportReportCsv);
    document.querySelectorAll('#report-range-chips button').forEach((b) =>
      b.addEventListener('click', () => setReportRange(b.dataset.range))
    );
    ['report-from', 'report-to', 'report-event'].forEach((id) =>
      $(id).addEventListener('change', () => {
        document.querySelectorAll('#report-range-chips button').forEach((b) => b.classList.remove('active'));
        renderReport();
      })
    );
    $('btn-set-upload-qris').addEventListener('click', async () => {
      const picked = await window.lumibooth.chooseImageFile('Pilih Gambar QRIS (berlaku untuk semua event)');
      if (!picked) return;
      const decoded = await window.lumibooth.decodeQris(picked.dataUrl);
      if (!decoded.ok) {
        alert(`QRIS tidak bisa dibaca: ${decoded.error}`);
        return;
      }
      state.settings = await window.lumibooth.saveSettings({
        paymentGateway: {
          qrisPayload: decoded.payload,
          qrisMerchantName: decoded.merchantName,
          qrisMerchantCity: decoded.merchantCity,
        },
      });
      renderGlobalQrisStatus();
    });
    $('btn-set-clear-qris').addEventListener('click', async () => {
      if (!confirm('Hapus QRIS global?')) return;
      state.settings = await window.lumibooth.saveSettings({
        paymentGateway: { qrisPayload: '', qrisMerchantName: '', qrisMerchantCity: '' },
      });
      renderGlobalQrisStatus();
    });
    $('btn-drive-disconnect').addEventListener('click', async () => {
      if (!confirm('Putuskan Google Drive? Sesi baru akan memakai link lokal.')) return;
      renderDriveStatus(await window.lumibooth.disconnectDrive());
    });
    // Link Drive jadi belakangan (mis. sinyal lambat): perbarui QR di layar hasil bila sesinya sama
    window.lumibooth.onDriveSessionLink(({ sessionId, url, qrDataUrl }) => {
      if (state.session.savedSessionId !== sessionId) return;
      state.session.shareUrl = url;
      state.session.qrDataUrl = qrDataUrl;
      $('result-qr-img').src = qrDataUrl;
      $('result-share-url').textContent = url;
    });
    window.lumibooth.onDriveStatus((st) => {
      if (!$('modal-settings').classList.contains('hidden')) renderDriveStatus(st);
    });
    document.querySelectorAll('[data-copy-target]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const val = $(btn.dataset.copyTarget).value;
        try {
          await navigator.clipboard.writeText(val);
          btn.textContent = 'Tersalin';
          setTimeout(() => (btn.textContent = 'Salin'), 1500);
        } catch (_) {}
      });
    });
    $('btn-pick-hotfolder').addEventListener('click', async () => {
      const dir = await window.lumibooth.chooseFolder('Pilih Hot Folder DSLR');
      if (dir) $('set-hotfolder').value = dir;
    });
    $('btn-pick-output').addEventListener('click', async () => {
      const dir = await window.lumibooth.chooseFolder('Pilih Folder Simpan Hasil');
      if (dir) $('set-output-dir').value = dir;
    });
    $('btn-close-gallery').addEventListener('click', () => $('modal-gallery').classList.add('hidden'));

    // Shortcuts
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') {
        requestGlobalAdmin(() => showScreen('events'));
      } else if (e.code === 'Space' && state.currentScreen === 'capture' && document.activeElement.tagName !== 'INPUT') {
        e.preventDefault();
        triggerShot();
      }
    });
  }

  window.addEventListener('DOMContentLoaded', init);
})();
