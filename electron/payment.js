const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { makeQrisWithAmount, decodeQrisImage } = require('./qris');

const TX_STATES = {
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  PAID: 'PAID',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
};

const WEAK_PINS = new Set(['0000', '1111', '1234', '4321', '123456', '000000', '111111']);

function resolveTemplatePricing(eventObj, templateObj) {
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

function getTransactionsPath(eventDir) {
  return path.join(eventDir, 'transactions.json');
}

function readTransactions(eventDir) {
  const txPath = getTransactionsPath(eventDir);
  if (!fs.existsSync(txPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(txPath, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function writeTransactions(eventDir, list) {
  fs.mkdirSync(eventDir, { recursive: true });
  const txPath = getTransactionsPath(eventDir);
  const tmpPath = `${txPath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(list.slice(0, 1000), null, 2), 'utf-8');
  fs.renameSync(tmpPath, txPath);
}

function expireIfNeeded(tx) {
  if (!tx) return tx;
  if (
    (tx.status === TX_STATES.PENDING_PAYMENT || tx.status === TX_STATES.PENDING_VERIFICATION) &&
    tx.expiresAt &&
    Date.now() > new Date(tx.expiresAt).getTime()
  ) {
    tx.status = TX_STATES.EXPIRED;
  }
  return tx;
}

async function createMidtransDynamicQris({ serverKey, isProduction, orderId, amount }) {
  const host = isProduction ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  const auth = Buffer.from(`${serverKey}:`).toString('base64');
  const res = await fetch(`${host}/v2/charge`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({
      payment_type: 'qris',
      transaction_details: {
        order_id: orderId,
        gross_amount: Math.round(amount),
      },
      qris: { acquirer: 'gopay' },
    }),
  });
  const data = await res.json();
  if (!res.ok || (data.status_code && !String(data.status_code).startsWith('2'))) {
    throw new Error(data.status_message || 'Midtrans gagal membuat QRIS dinamis');
  }
  const qrAction = (data.actions || []).find((a) => a.name === 'generate-qr-code');
  const qrString = data.qr_string || '';
  const qrDataUrl = qrString
    ? await QRCode.toDataURL(qrString, { margin: 2, width: 320 })
    : qrAction?.url || '';
  return {
    provider: 'midtrans',
    providerOrderId: data.order_id || orderId,
    qrString,
    qrDataUrl,
    expiresAt: data.expiry_time ? new Date(data.expiry_time).toISOString() : null,
  };
}

async function checkMidtransStatus({ serverKey, isProduction, orderId }) {
  const host = isProduction ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  const auth = Buffer.from(`${serverKey}:`).toString('base64');
  const res = await fetch(`${host}/v2/${encodeURIComponent(orderId)}/status`, {
    headers: { Accept: 'application/json', Authorization: `Basic ${auth}` },
  });
  const data = await res.json();
  const st = String(data.transaction_status || '').toLowerCase();
  if (st === 'settlement' || st === 'capture') return TX_STATES.PAID;
  if (st === 'expire') return TX_STATES.EXPIRED;
  if (st === 'cancel' || st === 'deny') return TX_STATES.REJECTED;
  return null;
}

async function createXenditDynamicQris({ secretKey, orderId, amount, expiresAtIso }) {
  const auth = Buffer.from(`${secretKey}:`).toString('base64');
  const res = await fetch('https://api.xendit.co/qr_codes', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({
      external_id: orderId,
      type: 'DYNAMIC',
      currency: 'IDR',
      amount: Math.round(amount),
      expires_at: expiresAtIso,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.qr_string) {
    throw new Error(data.message || 'Xendit gagal membuat QRIS dinamis');
  }
  const qrDataUrl = await QRCode.toDataURL(data.qr_string, { margin: 2, width: 320 });
  return {
    provider: 'xendit',
    providerOrderId: data.id || data.external_id || orderId,
    qrString: data.qr_string,
    qrDataUrl,
    expiresAt: data.expires_at || expiresAtIso,
  };
}

async function checkXenditStatus({ secretKey, providerOrderId }) {
  const auth = Buffer.from(`${secretKey}:`).toString('base64');
  const res = await fetch(`https://api.xendit.co/qr_codes/${encodeURIComponent(providerOrderId)}`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  const data = await res.json();
  const st = String(data.status || '').toUpperCase();
  if (st === 'COMPLETED' || st === 'PAID') return TX_STATES.PAID;
  if (st === 'INACTIVE' || st === 'EXPIRED') return TX_STATES.EXPIRED;
  return null;
}

function getEffectiveProviderInfo(settings) {
  const gw = settings?.paymentGateway || {};
  const provider = gw.provider || 'none';
  if (provider === 'midtrans' && gw.midtransServerKey) {
    return {
      configured: true,
      provider: 'midtrans',
      modeLabel: gw.isProduction ? 'Midtrans Production (Dynamic QRIS)' : 'Midtrans Sandbox (Dynamic QRIS)',
    };
  }
  if (provider === 'xendit' && gw.xenditSecretKey) {
    return {
      configured: true,
      provider: 'xendit',
      modeLabel: 'Xendit Dynamic QRIS',
    };
  }
  if (provider === 'dana-notif') {
    return {
      configured: true,
      provider: 'dana-notif',
      modeLabel: 'QRIS Nominal Otomatis + Verifikasi Notifikasi DANA (MacroDroid)',
    };
  }
  return {
    configured: false,
    provider: 'manual',
    modeLabel: 'Manual Verification Mode (No Live Dynamic QRIS Provider Configured)',
  };
}

function createPaymentService({ getEventDir, loadEvent, getSettings }) {
  // Lockout sederhana: 5x salah PIN -> dikunci 60 detik per event (anti tebak PIN oleh customer)
  const pinAttempts = new Map();
  const MAX_PIN_ATTEMPTS = 5;
  const PIN_LOCK_MS = 60 * 1000;

  function getExpectedStaffPin(eventObj) {
    const settings = getSettings();
    return String(eventObj?.payment?.verificationPin || settings?.adminPin || '').trim();
  }

  function isWeakPin(pin) {
    return !pin || pin.length < 4 || WEAK_PINS.has(pin);
  }

  function verifyStaffPin(eventObj, inputPin) {
    const key = eventObj?.id || 'global';
    const rec = pinAttempts.get(key) || { count: 0, lockedUntil: 0 };
    if (rec.lockedUntil > Date.now()) {
      const sec = Math.ceil((rec.lockedUntil - Date.now()) / 1000);
      throw new Error(`Terlalu banyak percobaan PIN. Coba lagi dalam ${sec} detik.`);
    }
    const expected = getExpectedStaffPin(eventObj);
    // PIN kosong / default (mis. 1234) tidak pernah diterima
    if (isWeakPin(expected)) return false;
    const ok = String(inputPin || '').trim() === expected;
    if (ok) {
      pinAttempts.delete(key);
    } else {
      rec.count += 1;
      if (rec.count >= MAX_PIN_ATTEMPTS) {
        rec.count = 0;
        rec.lockedUntil = Date.now() + PIN_LOCK_MS;
      }
      pinAttempts.set(key, rec);
    }
    return ok;
  }

  function forEachEventTransactions(fn) {
    const eventsRoot = path.dirname(getEventDir('dummy'));
    if (!fs.existsSync(eventsRoot)) return;
    for (const entry of fs.readdirSync(eventsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(eventsRoot, entry.name);
      if (fn(dir, readTransactions(dir)) === false) return;
    }
  }

  function isOpenTx(tx) {
    return (
      (tx.status === TX_STATES.PENDING_PAYMENT || tx.status === TX_STATES.PENDING_VERIFICATION) &&
      (!tx.expiresAt || new Date(tx.expiresAt).getTime() > Date.now())
    );
  }

  // Kode unik 1..199 rupiah supaya nominal tiap transaksi yang sedang menunggu tidak kembar
  function pickUniqueCode(baseAmount) {
    const used = new Set();
    forEachEventTransactions((_dir, list) => {
      list.forEach((t) => {
        if (t.provider === 'dana-notif' && isOpenTx(t)) used.add(Number(t.amount));
      });
    });
    const candidates = [];
    for (let c = 1; c <= 199; c++) if (!used.has(baseAmount + c)) candidates.push(c);
    if (!candidates.length) throw new Error('Terlalu banyak transaksi menunggu. Coba lagi sebentar.');
    return candidates[crypto.randomInt(candidates.length)];
  }

  const qrisPayloadCache = new Map();
  // Urutan: QRIS khusus event -> QRIS global (Pengaturan) 
  function resolveEventQrisPayload(ev) {
    if (ev.payment?.qrisPayload) return ev.payment.qrisPayload;
    const globalGw = getSettings()?.paymentGateway || {};
    const img = ev.payment?.qrisImageDataUrl;
    if (!img && globalGw.qrisPayload) return globalGw.qrisPayload;
    if (!img) throw new Error('QRIS belum di-upload. Upload di Pengaturan (QRIS global) atau di Pengaturan Event.');
    const key = crypto.createHash('sha1').update(img).digest('hex');
    if (!qrisPayloadCache.has(key)) qrisPayloadCache.set(key, decodeQrisImage(img).payload);
    return qrisPayloadCache.get(key);
  }

  // "Rp20.037 diterima di ..." -> 20037
  function parseDanaAmount(text) {
    const m = String(text || '').match(/Rp\s?([\d.]+)(?:,(\d{1,2}))?/i);
    if (!m) return null;
    const n = Number(m[1].replace(/\./g, ''));
    return Number.isFinite(n) && n > 0 ? n : null;
  }

  function safeEqual(a, b) {
    const ba = Buffer.from(String(a || ''));
    const bb = Buffer.from(String(b || ''));
    return ba.length === bb.length && ba.length > 0 && crypto.timingSafeEqual(ba, bb);
  }

  function handleDanaNotification({ headers, body }) {
    const settings = getSettings();
    const secret = settings?.paymentGateway?.danaNotifSecret;
    const given = headers['x-booth-secret'] || body?.secret;
    if (!secret || !safeEqual(given, secret)) {
      return { ok: false, status: 403, error: 'Secret tidak valid' };
    }
    const title = String(body?.title || '');
    const text = String(body?.text || '');
    const combined = `${title} ${text}`;
    if (!/pembayaran masuk|diterima/i.test(combined)) {
      return { ok: true, matched: false, reason: 'Bukan notifikasi pembayaran masuk' };
    }
    const amount = parseDanaAmount(text) ?? parseDanaAmount(title);
    if (!amount) return { ok: true, matched: false, reason: 'Nominal tidak ditemukan' };

    let matched = null;
    forEachEventTransactions((dir, list) => {
      const tx = list.find((t) => t.provider === 'dana-notif' && Number(t.amount) === amount && isOpenTx(t));
      if (!tx) return true;
      tx.status = TX_STATES.PAID;
      tx.verifiedBy = 'Notifikasi DANA (otomatis)';
      tx.verifiedAt = new Date().toISOString();
      tx.providerNotification = text.slice(0, 200);
      writeTransactions(dir, list);
      matched = { txId: tx.id, eventId: tx.eventId };
      return false;
    });

    if (!matched) {
      logUnmatchedPayment({ amount, title, text });
      return { ok: true, matched: false, amount, reason: 'Tidak ada transaksi menunggu dengan nominal ini' };
    }
    return { ok: true, matched: true, amount, ...matched };
  }

  function logUnmatchedPayment(entry) {
    try {
      const root = path.dirname(path.dirname(getEventDir('dummy')));
      const file = path.join(root, 'unmatched-payments.json');
      const list = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : [];
      list.unshift({ ...entry, receivedAt: new Date().toISOString() });
      fs.writeFileSync(file, JSON.stringify(list.slice(0, 500), null, 2), 'utf-8');
    } catch (_) {}
  }

  async function createTransaction({ eventId, templateId, type = 'session', quantity = 1, sessionRef = null }) {
    const ev = loadEvent(eventId);
    if (!ev) throw new Error('Event tidak ditemukan');
    const tpl = (ev.templates || []).find((t) => t.id === templateId);
    if (!tpl) throw new Error('Template tidak ditemukan pada event ini');

    if (isWeakPin(getExpectedStaffPin(ev))) {
      throw new Error(
        'PIN petugas event ini belum diganti (masih kosong/default seperti 1234). Admin harus mengatur PIN petugas minimal 4 digit di Pengaturan Event sebelum event dipakai.'
      );
    }

    const pricing = resolveTemplatePricing(ev, tpl);
    const useQris = ev.payment?.useQris !== false;
    const qty = type === 'extra_print' ? Math.max(1, Math.min(20, Number(quantity) || 1)) : 1;
    const unitPrice = type === 'extra_print' ? pricing.extraPrintPrice : pricing.sessionPrice;
    const amount = unitPrice * qty;

    if (amount <= 0) {
      throw new Error('Harga transaksi harus lebih besar dari Rp0.');
    }

    const id = `TX-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const expiryMinutes = 10;
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000).toISOString();
    const settings = getSettings();
    const gw = settings?.paymentGateway || {};
    const providerInfo = getEffectiveProviderInfo(settings);

    const tx = {
      id,
      eventId: ev.id,
      eventName: ev.name,
      templateId: tpl.id,
      templateName: tpl.name,
      sessionRef: sessionRef || `SES-${Date.now().toString(36).toUpperCase()}`,
      type,
      paymentMethod: useQris ? 'QRIS' : 'CASH',
      printSize: pricing.printSize,
      includedPrintsSnapshot: type === 'session' ? pricing.includedPrints : 0,
      includedPrintsUsed: 0,
      extraPrintsConsumed: false,
      quantity: qty,
      unitPrice,
      amount,
      status: TX_STATES.PENDING_PAYMENT,
      isDynamicQris: false,
      provider: useQris ? providerInfo.provider : 'cash',
      providerModeLabel: useQris ? providerInfo.modeLabel : 'Cash / Pay at Cashier',
      providerOrderId: id,
      qrString: '',
      qrDataUrl: '',
      providerError: '',
      expiresAt,
      customerConfirmedAt: null,
      verifiedBy: null,
      verifiedAt: null,
      createdAt: new Date().toISOString(),
    };

    if (useQris) {
      if (gw.provider === 'midtrans' && gw.midtransServerKey) {
        try {
          const dyn = await createMidtransDynamicQris({
            serverKey: gw.midtransServerKey,
            isProduction: Boolean(gw.isProduction),
            orderId: id,
            amount,
          });
          tx.isDynamicQris = true;
          tx.providerOrderId = dyn.providerOrderId;
          tx.qrString = dyn.qrString;
          tx.qrDataUrl = dyn.qrDataUrl;
          if (dyn.expiresAt) tx.expiresAt = dyn.expiresAt;
        } catch (err) {
          tx.providerError = err.message;
        }
      } else if (gw.provider === 'xendit' && gw.xenditSecretKey) {
        try {
          const dyn = await createXenditDynamicQris({
            secretKey: gw.xenditSecretKey,
            orderId: id,
            amount,
            expiresAtIso: expiresAt,
          });
          tx.isDynamicQris = true;
          tx.providerOrderId = dyn.providerOrderId;
          tx.qrString = dyn.qrString;
          tx.qrDataUrl = dyn.qrDataUrl;
          if (dyn.expiresAt) tx.expiresAt = dyn.expiresAt;
        } catch (err) {
          tx.providerError = err.message;
        }
      }

      if (gw.provider === 'dana-notif') {
        try {
          const payload = resolveEventQrisPayload(ev);
          const uniqueCode = pickUniqueCode(amount);
          const finalAmount = amount + uniqueCode;
          tx.qrString = makeQrisWithAmount(payload, finalAmount);
          tx.qrDataUrl = await QRCode.toDataURL(tx.qrString, { width: 640, margin: 2, errorCorrectionLevel: 'M' });
          tx.baseAmount = amount;
          tx.uniqueCode = uniqueCode;
          tx.amount = finalAmount;
          tx.isDynamicQris = true;
        } catch (err) {
          tx.providerError = err.message;
        }
      }

      // Fallback ONLY for clearly labeled manual/static QRIS verification if admin uploaded an image
      if (!tx.isDynamicQris && ev.payment?.qrisImageDataUrl) {
        tx.qrDataUrl = ev.payment.qrisImageDataUrl;
      }
    }

    const dir = getEventDir(ev.id);
    const list = readTransactions(dir);
    list.unshift(tx);
    writeTransactions(dir, list);
    return tx;
  }

  async function refreshAndGetTransaction(eventId, txId) {
    const dir = getEventDir(eventId);
    const list = readTransactions(dir);
    const tx = list.find((t) => t.id === txId);
    if (!tx) return null;

    const beforeStatus = tx.status;
    expireIfNeeded(tx);

    if (tx.isDynamicQris && (tx.status === TX_STATES.PENDING_PAYMENT || tx.status === TX_STATES.PENDING_VERIFICATION)) {
      const settings = getSettings();
      const gw = settings?.paymentGateway || {};
      try {
        let next = null;
        if (tx.provider === 'midtrans' && gw.midtransServerKey) {
          next = await checkMidtransStatus({
            serverKey: gw.midtransServerKey,
            isProduction: Boolean(gw.isProduction),
            orderId: tx.providerOrderId,
          });
        } else if (tx.provider === 'xendit' && gw.xenditSecretKey) {
          next = await checkXenditStatus({
            secretKey: gw.xenditSecretKey,
            providerOrderId: tx.providerOrderId,
          });
        }
        if (next && next !== tx.status) {
          tx.status = next;
          if (next === TX_STATES.PAID) {
            tx.verifiedBy = `${tx.provider.toUpperCase()} API`;
            tx.verifiedAt = new Date().toISOString();
          }
        }
      } catch (_) {}
    }

    if (tx.status !== beforeStatus) {
      writeTransactions(dir, list);
    }
    return tx;
  }

  function customerConfirmPayment(eventId, txId) {
    const dir = getEventDir(eventId);
    const list = readTransactions(dir);
    const tx = list.find((t) => t.id === txId);
    if (!tx) throw new Error('Transaksi tidak ditemukan');
    expireIfNeeded(tx);
    if (tx.status === TX_STATES.EXPIRED) {
      writeTransactions(dir, list);
      throw new Error('Transaksi sudah kedaluwarsa. Silakan buat transaksi baru.');
    }
    if (tx.status === TX_STATES.REJECTED) {
      throw new Error('Transaksi ini telah ditolak oleh petugas.');
    }
    if (tx.paymentMethod !== 'QRIS') {
      throw new Error('Pembayaran tunai hanya dapat dikonfirmasi oleh petugas/kasir.');
    }
    if (tx.status === TX_STATES.PENDING_PAYMENT) {
      tx.status = TX_STATES.PENDING_VERIFICATION;
      tx.customerConfirmedAt = new Date().toISOString();
      writeTransactions(dir, list);
    }
    return tx;
  }

  function adminApprovePayment(eventId, txId, pinInput, staffName = 'Staff/Admin') {
    const ev = loadEvent(eventId);
    if (!ev) throw new Error('Event tidak ditemukan');
    if (!verifyStaffPin(ev, pinInput)) {
      throw new Error('PIN Petugas / Admin tidak valid');
    }

    const dir = getEventDir(eventId);
    const list = readTransactions(dir);
    const tx = list.find((t) => t.id === txId);
    if (!tx) throw new Error('Transaksi tidak ditemukan');
    expireIfNeeded(tx);
    if (tx.status === TX_STATES.EXPIRED) {
      writeTransactions(dir, list);
      throw new Error('Transaksi sudah kedaluwarsa dan tidak dapat disetujui.');
    }
    if (tx.status === TX_STATES.REJECTED) {
      throw new Error('Transaksi yang sudah ditolak tidak dapat disetujui.');
    }

    tx.status = TX_STATES.PAID;
    tx.verifiedBy = staffName;
    tx.verifiedAt = new Date().toISOString();
    writeTransactions(dir, list);
    return tx;
  }

  function adminRejectPayment(eventId, txId, pinInput, reason = 'Ditolak oleh petugas') {
    const ev = loadEvent(eventId);
    if (!ev) throw new Error('Event tidak ditemukan');
    if (!verifyStaffPin(ev, pinInput)) {
      throw new Error('PIN Petugas / Admin tidak valid');
    }

    const dir = getEventDir(eventId);
    const list = readTransactions(dir);
    const tx = list.find((t) => t.id === txId);
    if (!tx) throw new Error('Transaksi tidak ditemukan');
    if (tx.status === TX_STATES.PAID) {
      throw new Error('Transaksi yang sudah lunas tidak dapat ditolak.');
    }

    tx.status = TX_STATES.REJECTED;
    tx.rejectedReason = reason;
    tx.verifiedAt = new Date().toISOString();
    writeTransactions(dir, list);
    return tx;
  }

  function listEventTransactions(eventId) {
    const dir = getEventDir(eventId);
    const list = readTransactions(dir);
    let dirty = false;
    for (const tx of list) {
      const prev = tx.status;
      expireIfNeeded(tx);
      if (tx.status !== prev) dirty = true;
    }
    if (dirty) writeTransactions(dir, list);
    return list;
  }

  // Semua transaksi dari semua event (untuk laporan penjualan), tanpa data QR yang berat
  function listAllTransactions() {
    const out = [];
    forEachEventTransactions((dir, list) => {
      let dirty = false;
      list.forEach((tx) => {
        const prev = tx.status;
        expireIfNeeded(tx);
        if (tx.status !== prev) dirty = true;
        const { qrDataUrl, qrString, ...lite } = tx;
        out.push(lite);
      });
      if (dirty) writeTransactions(dir, list);
    });
    return out;
  }

  function assertSessionUnlocked({ eventId, templateId, transactionId }) {
    const ev = loadEvent(eventId);
    if (!ev) return { allowed: false, reason: 'Event tidak ditemukan' };
    const tpl = (ev.templates || []).find((t) => t.id === templateId);
    if (!tpl) return { allowed: false, reason: 'Template tidak ditemukan' };

    const dir = getEventDir(eventId);
    const list = readTransactions(dir);
    const tx = list.find((t) => t.id === transactionId);
    if (!tx) return { allowed: false, reason: 'Transaksi pembayaran belum dibuat' };

    const prev = tx.status;
    expireIfNeeded(tx);
    if (tx.status !== prev) writeTransactions(dir, list);

    if (tx.eventId !== eventId || tx.templateId !== templateId || tx.type !== 'session') {
      return { allowed: false, reason: 'Transaksi tidak sesuai dengan event/template aktif' };
    }
    if (tx.status !== TX_STATES.PAID) {
      return { allowed: false, reason: `Sesi terkunci (Status: ${tx.status})` };
    }
    return { allowed: true, transaction: tx };
  }

  function authorizeAndConsumePrint({ eventId, sessionTxId, extraTxId, kind }) {
    const dir = getEventDir(eventId);
    const list = readTransactions(dir);

    if (kind === 'included') {
      const stx = list.find((t) => t.id === sessionTxId && t.type === 'session');
      if (!stx || stx.status !== TX_STATES.PAID) {
        throw new Error('Pembayaran sesi belum terverifikasi');
      }
      const left = (stx.includedPrintsSnapshot || 0) - (stx.includedPrintsUsed || 0);
      if (left <= 0) {
        throw new Error('Kuota cetak paket awal sudah habis');
      }
      stx.includedPrintsUsed = (stx.includedPrintsUsed || 0) + 1;
      writeTransactions(dir, list);
      return { copies: 1, printSize: stx.printSize, remainingIncluded: left - 1 };
    }

    if (kind === 'extra') {
      const etx = list.find((t) => t.id === extraTxId && t.type === 'extra_print');
      if (!etx) throw new Error('Transaksi cetak tambahan tidak ditemukan');
      expireIfNeeded(etx);
      if (etx.status !== TX_STATES.PAID) {
        throw new Error(`Cetak tambahan belum dibayar/verifikasi (${etx.status})`);
      }
      if (etx.extraPrintsConsumed) {
        throw new Error('Transaksi cetak tambahan ini sudah dicetak');
      }
      etx.extraPrintsConsumed = true;
      writeTransactions(dir, list);
      return { copies: etx.quantity || 1, printSize: etx.printSize };
    }

    throw new Error('Jenis cetak tidak valid');
  }

  function handleProviderWebhook({ provider, headers, body }) {
    if (provider === 'dana-notif') return handleDanaNotification({ headers, body });
    const settings = getSettings();
    const gw = settings?.paymentGateway || {};
    if (provider === 'midtrans' && gw.midtransServerKey) {
      const sigRaw = `${body.order_id || ''}${body.status_code || ''}${body.gross_amount || ''}${gw.midtransServerKey}`;
      const expectedSig = crypto.createHash('sha512').update(sigRaw).digest('hex');
      if (body.signature_key !== expectedSig) {
        return { ok: false, status: 403, error: 'Invalid Midtrans signature' };
      }
      const orderId = body.order_id;
      const st = String(body.transaction_status || '').toLowerCase();
      const mapped =
        st === 'settlement' || st === 'capture'
          ? TX_STATES.PAID
          : st === 'expire'
            ? TX_STATES.EXPIRED
            : st === 'cancel' || st === 'deny'
              ? TX_STATES.REJECTED
              : null;
      if (mapped && orderId) {
        updateTransactionAcrossEvents(orderId, mapped, 'MIDTRANS WEBHOOK');
      }
      return { ok: true };
    }

    if (provider === 'xendit' && gw.xenditWebhookToken) {
      if (headers['x-callback-token'] !== gw.xenditWebhookToken) {
        return { ok: false, status: 403, error: 'Invalid Xendit callback token' };
      }
      const orderId = body.external_id || body.qr_code?.external_id;
      const st = String(body.status || '').toUpperCase();
      const mapped = st === 'COMPLETED' || st === 'PAID' ? TX_STATES.PAID : null;
      if (mapped && orderId) {
        updateTransactionAcrossEvents(orderId, mapped, 'XENDIT WEBHOOK');
      }
      return { ok: true };
    }

    return { ok: false, status: 400, error: 'Unsupported or unconfigured webhook provider' };
  }

  function updateTransactionAcrossEvents(orderId, newStatus, verifiedBy) {
    const eventsRoot = path.dirname(getEventDir('dummy'));
    if (!fs.existsSync(eventsRoot)) return false;
    for (const entry of fs.readdirSync(eventsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(eventsRoot, entry.name);
      const list = readTransactions(dir);
      const tx = list.find((t) => t.id === orderId || t.providerOrderId === orderId);
      if (tx) {
        tx.status = newStatus;
        if (newStatus === TX_STATES.PAID) {
          tx.verifiedBy = verifiedBy;
          tx.verifiedAt = new Date().toISOString();
        }
        writeTransactions(dir, list);
        return true;
      }
    }
    return false;
  }

  return {
    TX_STATES,
    resolveTemplatePricing,
    verifyStaffPin,
    createTransaction,
    refreshAndGetTransaction,
    customerConfirmPayment,
    adminApprovePayment,
    adminRejectPayment,
    listEventTransactions,
    listAllTransactions,
    assertSessionUnlocked,
    authorizeAndConsumePrint,
    handleProviderWebhook,
    getProviderInfo: () => getEffectiveProviderInfo(getSettings()),
  };
}

module.exports = { createPaymentService, resolveTemplatePricing, TX_STATES };
