const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

function getLocalLanIPs() {
  const interfaces = os.networkInterfaces();
  const candidates = [];

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue;
    const lower = name.toLowerCase();
    const isVirtual =
      lower.includes('vethernet') ||
      lower.includes('wsl') ||
      lower.includes('virtualbox') ||
      lower.includes('vmware') ||
      lower.includes('docker') ||
      lower.includes('loopback');

    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        let score = 0;
        if (!isVirtual) score += 100;
        if (lower.includes('wi-fi') || lower.includes('wifi') || lower.includes('wlan')) score += 50;
        if (addr.address.startsWith('192.168.')) score += 30;
        else if (addr.address.startsWith('10.')) score += 20;
        else if (addr.address.startsWith('172.')) score += 10;

        candidates.push({ name, address: addr.address, score, isVirtual });
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildShareHtml({ sessionId, meta, hasLiveGif, hasSlideshowGif, rawFiles, brandName }) {
  const title = escapeHtml(brandName || 'Atelier Booth');
  const createdAt = meta && meta.createdAt ? new Date(meta.createdAt).toLocaleString('id-ID') : '';
  const caption = escapeHtml((meta && meta.caption) || '');

  const rawButtons = (rawFiles || [])
    .map(
      (file, idx) => `
      <a class="raw-card" href="/file/${encodeURIComponent(sessionId)}/${encodeURIComponent(file)}?download=1" download="${escapeHtml(file)}">
        <img src="/file/${encodeURIComponent(sessionId)}/${encodeURIComponent(file)}" alt="Foto ${idx + 1}" loading="lazy" />
        <span>Foto #${idx + 1}</span>
      </a>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title} — Unduh Kenangan</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f4f0e8;
      color: #171513;
      min-height: 100vh;
      padding: 28px 16px 48px;
      display: flex;
      justify-content: center;
    }
    .container {
      width: 100%;
      max-width: 440px;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }
    .header {
      text-align: center;
      padding-bottom: 12px;
      border-bottom: 1px solid #dcd5c8;
    }
    .brand {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.24em;
      text-transform: uppercase;
      color: #8c6e3b;
      margin-bottom: 8px;
    }
    h1 {
      font-family: "Palatino Linotype", Georgia, serif;
      font-size: 28px;
      font-weight: 500;
      letter-spacing: 0.01em;
    }
    .sub { font-size: 12px; color: #756e65; margin-top: 4px; letter-spacing: 0.04em; }
    .card {
      background: #fcfbf8;
      border-radius: 4px;
      padding: 16px;
      border: 1px solid #dfd9ce;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .preview-wrap {
      background: #ece6db;
      padding: 14px;
      display: flex;
      justify-content: center;
      align-items: center;
    }
    .preview-wrap img {
      max-width: 100%;
      max-height: 62vh;
      box-shadow: 0 12px 28px rgba(0, 0, 0, 0.14);
    }
    .actions {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .btn {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      padding: 13px 16px;
      border-radius: 2px;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      text-decoration: none;
    }
    .btn-primary {
      background: #171513;
      color: #f4f0e8;
    }
    .btn-secondary {
      background: transparent;
      color: #171513;
      border: 1px solid #c9bfa9;
    }
    .section-title {
      font-size: 11px;
      font-weight: 700;
      color: #8c6e3b;
      text-transform: uppercase;
      letter-spacing: 0.18em;
    }
    .raw-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
    }
    .raw-card {
      background: #f4f0e8;
      border: 1px solid #dfd9ce;
      border-radius: 2px;
      padding: 8px;
      text-decoration: none;
      color: #171513;
      display: flex;
      flex-direction: column;
      gap: 6px;
      text-align: center;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .raw-card img {
      width: 100%;
      aspect-ratio: 4 / 3;
      object-fit: cover;
    }
    .footer {
      text-align: center;
      font-size: 11px;
      letter-spacing: 0.1em;
      text-transform: uppercase;
      color: #8c8277;
      margin-top: 4px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="brand">${title}</div>
      <h1>Digital Keepsake</h1>
      ${caption ? `<p class="sub">${caption}</p>` : ''}
      ${createdAt ? `<p class="sub">${escapeHtml(createdAt)}</p>` : ''}
    </div>

    <div class="card">
      <div class="section-title">Foto Cetak</div>
      <div class="preview-wrap">
        <img src="/file/${encodeURIComponent(sessionId)}/strip.png" alt="Photobooth Print" />
      </div>
      <div class="actions">
        <a class="btn btn-primary" href="/file/${encodeURIComponent(sessionId)}/strip.png?download=1" download="photo-${escapeHtml(sessionId)}.png">
          Unduh Foto (PNG)
        </a>
        ${hasSlideshowGif ? `
        <a class="btn btn-secondary" href="/file/${encodeURIComponent(sessionId)}/slideshow.gif?download=1" download="animasi-${escapeHtml(sessionId)}.gif">
          Unduh Animasi GIF (Slideshow)
        </a>` : ''}
        ${hasLiveGif ? `
        <a class="btn btn-secondary" href="/file/${encodeURIComponent(sessionId)}/live.gif?download=1" download="livephoto-${escapeHtml(sessionId)}.gif">
          Unduh Live Photo (GIF)
        </a>` : ''}
      </div>
    </div>

    ${hasSlideshowGif ? `
    <div class="card">
      <div class="section-title">Animasi GIF</div>
      <div class="preview-wrap">
        <img src="/file/${encodeURIComponent(sessionId)}/slideshow.gif" alt="Animasi Slideshow GIF" />
      </div>
    </div>` : ''}

    ${hasLiveGif ? `
    <div class="card">
      <div class="section-title">Live Photo</div>
      <div class="preview-wrap">
        <img src="/file/${encodeURIComponent(sessionId)}/live.gif" alt="Live Photo" />
      </div>
    </div>` : ''}

    ${rawButtons ? `
    <div class="card">
      <div class="section-title">Foto Individual</div>
      <div class="raw-grid">${rawButtons}</div>
    </div>` : ''}

    <p class="footer">${title}</p>
  </div>
</body>
</html>`;
}

function createShareServer({ getOutputDir, getBrandName, onPaymentWebhook }) {
  let server = null;
  let activePort = 4820;

  const requestHandler = (req, res) => {
    const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const parts = reqUrl.pathname.split('/').filter(Boolean);

    if (req.method === 'POST' && parts[0] === 'api' && parts[1] === 'payment' && parts[2] === 'webhook' && parts[3]) {
      let rawBody = '';
      req.on('data', (chunk) => {
        if (rawBody.length < 256 * 1024) rawBody += chunk.toString();
      });
      req.on('end', () => {
        try {
          const parsed = rawBody ? JSON.parse(rawBody) : {};
          const outcome = typeof onPaymentWebhook === 'function'
            ? onPaymentWebhook({ provider: parts[3], headers: req.headers, body: parsed })
            : { ok: false, status: 404, error: 'Webhook handler not configured' };
          res.writeHead(outcome.ok ? 200 : outcome.status || 400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(outcome));
        } catch (err) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: err.message }));
        }
      });
      return;
    }

    if (reqUrl.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, port: activePort, ips: getLocalLanIPs() }));
      return;
    }

    if (parts[0] === 'share' && parts[1]) {
      const sessionId = path.basename(decodeURIComponent(parts[1]));
      const sessionDir = path.join(getOutputDir(), sessionId);
      const stripPath = path.join(sessionDir, 'strip.png');

      if (!fs.existsSync(stripPath)) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<h2>Sesi foto tidak ditemukan.</h2>');
        return;
      }

      let meta = {};
      const metaPath = path.join(sessionDir, 'meta.json');
      if (fs.existsSync(metaPath)) {
        try {
          meta = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
        } catch (_) {}
      }

      const hasLiveGif = fs.existsSync(path.join(sessionDir, 'live.gif'));
      const hasSlideshowGif = fs.existsSync(path.join(sessionDir, 'slideshow.gif'));
      const rawFiles = fs
        .readdirSync(sessionDir)
        .filter((f) => /^raw-\d+\.(png|jpg|jpeg)$/i.test(f))
        .sort();

      const html = buildShareHtml({
        sessionId,
        meta,
        hasLiveGif,
        hasSlideshowGif,
        rawFiles,
        brandName: getBrandName(),
      });

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(html);
      return;
    }

    if (parts[0] === 'file' && parts[1] && parts[2]) {
      const sessionId = path.basename(decodeURIComponent(parts[1]));
      const fileName = path.basename(decodeURIComponent(parts[2]));
      const sessionDir = path.resolve(getOutputDir(), sessionId);
      const filePath = path.resolve(sessionDir, fileName);

      if (!filePath.startsWith(sessionDir + path.sep) || !fs.existsSync(filePath)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }

      const ext = path.extname(fileName).toLowerCase();
      const mimeMap = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
      };
      const contentType = mimeMap[ext] || 'application/octet-stream';
      const headers = { 'Content-Type': contentType, 'Cache-Control': 'no-cache' };
      if (reqUrl.searchParams.get('download') === '1') {
        headers['Content-Disposition'] = `attachment; filename="${fileName}"`;
      }

      res.writeHead(200, headers);
      fs.createReadStream(filePath).pipe(res);
      return;
    }

    if (reqUrl.pathname === '/') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('LumiBooth Local Share Server Active');
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  };

  async function start(preferredPort = 4820) {
    if (server) return { port: activePort, ips: getLocalLanIPs() };

    let port = Number(preferredPort) || 4820;
    for (let attempt = 0; attempt < 15; attempt++) {
      try {
        await new Promise((resolve, reject) => {
          const s = http.createServer(requestHandler);
          s.once('error', reject);
          s.listen(port, '0.0.0.0', () => {
            server = s;
            activePort = port;
            resolve();
          });
        });
        return { port: activePort, ips: getLocalLanIPs() };
      } catch (err) {
        if (err && err.code === 'EADDRINUSE') {
          port += 1;
        } else {
          throw err;
        }
      }
    }
    throw new Error('Tidak dapat menemukan port kosong untuk server QR');
  }

  function stop() {
    if (server) {
      server.close();
      server = null;
    }
  }

  function getStatus(preferredIp) {
    const ips = getLocalLanIPs();
    const chosenIp =
      preferredIp && ips.some((i) => i.address === preferredIp)
        ? preferredIp
        : ips[0]
          ? ips[0].address
          : '127.0.0.1';
    return { port: activePort, ips, chosenIp };
  }

  return { start, stop, getStatus, getLocalLanIPs };
}

module.exports = { createShareServer, getLocalLanIPs };
