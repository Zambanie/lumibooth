const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

function resolveCloudflaredPath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'bin', 'cloudflared.exe'),
    path.join(__dirname, '..', 'bin', 'cloudflared.exe').replace('app.asar', 'app.asar.unpacked'),
    path.join(process.resourcesPath || '', 'bin', 'cloudflared.exe'),
  ];
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return null;
}

function createTunnelManager({ onStatusChange }) {
  let proc = null;
  let publicUrl = '';
  let status = 'idle'; // idle | connecting | online | unavailable | error
  let lastError = '';
  let intentionalStop = false;
  let retryTimer = null;

  function emit() {
    if (typeof onStatusChange === 'function') {
      onStatusChange({ status, publicUrl, lastError });
    }
  }

  function stop() {
    intentionalStop = true;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (proc) {
      try {
        proc.removeAllListeners('close');
        proc.kill();
      } catch (_) {}
      proc = null;
    }
    publicUrl = '';
    status = 'idle';
    emit();
  }

  function start({ port, enabled = true, customToken = '', customPublicBaseUrl = '' }) {
    stop();
    intentionalStop = false;
    lastError = '';

    const cleanCustomUrl = String(customPublicBaseUrl || '').trim().replace(/\/+$/, '');
    if (!enabled) {
      status = 'idle';
      emit();
      return;
    }

    if (cleanCustomUrl && !customToken) {
      publicUrl = cleanCustomUrl;
      status = 'online';
      emit();
      return;
    }

    const exePath = resolveCloudflaredPath();
    if (!exePath) {
      status = 'unavailable';
      lastError = 'Binary cloudflared.exe tidak ditemukan.';
      emit();
      return;
    }

    const token = String(customToken || '').trim();
    const args = token
      ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
      : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`];

    status = 'connecting';
    emit();

    try {
      proc = spawn(exePath, args, { windowsHide: true });

      const parseLine = (chunk) => {
        const text = chunk.toString();
        const match = text.match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (match && match[0]) {
          publicUrl = match[0].trim();
          status = 'online';
          lastError = '';
          emit();
        } else if (token && /Registered tunnel connection/i.test(text) && cleanCustomUrl) {
          publicUrl = cleanCustomUrl;
          status = 'online';
          lastError = '';
          emit();
        }
      };

      proc.stdout.on('data', parseLine);
      proc.stderr.on('data', parseLine);

      proc.on('error', (err) => {
        lastError = err.message;
        status = 'error';
        emit();
      });

      proc.on('close', () => {
        proc = null;
        if (!intentionalStop) {
          publicUrl = '';
          status = 'connecting';
          emit();
          retryTimer = setTimeout(() => {
            start({ port, enabled, customToken, customPublicBaseUrl });
          }, 8000);
        }
      });
    } catch (err) {
      lastError = err.message;
      status = 'error';
      emit();
    }
  }

  function getInfo() {
    return { status, publicUrl, lastError, hasBinary: Boolean(resolveCloudflaredPath()) };
  }

  return { start, stop, getInfo };
}

module.exports = { createTunnelManager, resolveCloudflaredPath };
