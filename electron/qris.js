// Utilitas QRIS (EMVCo MPM): baca payload, ubah QRIS statis jadi bernominal,
// dan dekode gambar QRIS menjadi payload string.

function crc16ccitt(str) {
  let crc = 0xffff;
  for (let i = 0; i < str.length; i++) {
    crc ^= str.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function parseTlv(payload) {
  const out = [];
  let i = 0;
  while (i < payload.length) {
    const tag = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(tag) || Number.isNaN(len)) throw new Error('Format QRIS tidak valid');
    const value = payload.slice(i + 4, i + 4 + len);
    if (value.length !== len) throw new Error('Format QRIS terpotong');
    out.push({ tag, value });
    i += 4 + len;
  }
  return out;
}

function buildTlv(items) {
  return items.map(({ tag, value }) => `${tag}${String(value.length).padStart(2, '0')}${value}`).join('');
}

function validateQrisPayload(payload) {
  const s = String(payload || '').trim();
  if (!s.startsWith('000201')) throw new Error('Bukan kode QRIS (header tidak dikenal)');
  const items = parseTlv(s);
  const crcItem = items.find((x) => x.tag === '63');
  if (!crcItem) throw new Error('QRIS tidak memiliki CRC');
  const body = s.slice(0, s.length - 4);
  if (crc16ccitt(body) !== crcItem.value.toUpperCase()) throw new Error('CRC QRIS tidak cocok');
  const get = (t) => items.find((x) => x.tag === t)?.value || '';
  return {
    payload: s,
    isStatic: get('01') === '11',
    merchantName: get('59'),
    merchantCity: get('60'),
  };
}

// Ubah QRIS (statis/dinamis) menjadi QRIS dinamis dengan nominal tetap.
function makeQrisWithAmount(staticPayload, amount) {
  const nominal = Math.round(Number(amount));
  if (!Number.isFinite(nominal) || nominal <= 0) throw new Error('Nominal QRIS tidak valid');
  const { payload } = validateQrisPayload(staticPayload);
  const items = parseTlv(payload).filter((x) => x.tag !== '63' && x.tag !== '54');
  const poi = items.find((x) => x.tag === '01');
  if (poi) poi.value = '12';
  items.push({ tag: '54', value: String(nominal) });
  items.sort((a, b) => Number(a.tag) - Number(b.tag));
  const body = `${buildTlv(items)}6304`;
  return body + crc16ccitt(body);
}

// Dekode gambar (data URL) QRIS memakai nativeImage Electron + jsQR.
function decodeQrisImage(dataUrl) {
  let jsQR;
  try {
    jsQR = require('jsqr');
  } catch (_) {
    throw new Error('Modul "jsqr" belum terpasang. Jalankan "npm install" di folder aplikasi.');
  }
  const { nativeImage } = require('electron');
  let img = nativeImage.createFromDataURL(dataUrl);
  if (img.isEmpty()) throw new Error('Gambar QRIS tidak bisa dibaca');

  const tryDecode = (image) => {
    const { width, height } = image.getSize();
    const bgra = image.toBitmap();
    const rgba = new Uint8ClampedArray(bgra.length);
    for (let i = 0; i < bgra.length; i += 4) {
      rgba[i] = bgra[i + 2];
      rgba[i + 1] = bgra[i + 1];
      rgba[i + 2] = bgra[i];
      rgba[i + 3] = 255;
    }
    const res = jsQR(rgba, width, height, { inversionAttempts: 'attemptBoth' });
    return res?.data || null;
  };

  let data = tryDecode(img);
  for (const w of [1200, 800, 600]) {
    if (data) break;
    if (img.getSize().width > w) data = tryDecode(img.resize({ width: w }));
  }
  if (!data) throw new Error('Kode QR tidak terdeteksi pada gambar. Gunakan gambar QRIS yang lebih jelas.');
  return validateQrisPayload(data);
}

module.exports = { crc16ccitt, parseTlv, validateQrisPayload, makeQrisWithAmount, decodeQrisImage };
