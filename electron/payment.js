const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const QRCode = require('qrcode');

const TX_STATES = {
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  PAID: 'PAID',
  REJECTED: 'REJECTED',
  EXPIRED: 'EXPIRED',
};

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
  return {
    configured: false,
    provider: 'manual',
    modeLabel: 'Manual Verification Mode (No Live Dynamic QRIS Provider Configured)',
  };
}

function createPaymentService({ getEventDir, loadEvent, getSettings }) {
  function verifyStaffPin(eventObj, inputPin) {
    const settings = getSettings();
    const expected = String(eventObj?.payment?.verificationPin || settings?.adminPin || '1234').trim();
    return String(inputPin || '').trim() === expected;
  }

  async function createTransaction({ eventId, templateId, type = 'session', quantity = 1, sessionRef = null }) {
    const ev = loadEvent(eventId);
    if (!ev) throw new Error('Event tidak ditemukan');
    const tpl = (ev.templates || []).find((t) => t.id === templateId);
    if (!tpl) throw new Error('Template tidak ditemukan pada event ini');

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
    assertSessionUnlocked,
    authorizeAndConsumePrint,
    handleProviderWebhook,
    getProviderInfo: () => getEffectiveProviderInfo(getSettings()),
  };
}

module.exports = { createPaymentService, resolveTemplatePricing, TX_STATES };
