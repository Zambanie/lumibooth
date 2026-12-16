window.BoothRenderer = (() => {
  const imageCache = new Map();

  // Setiap kotak (placeholder) punya photoNo = "diisi foto ke-berapa" (1-based).
  // Beberapa kotak boleh memakai foto yang sama. Jumlah jepretan = jumlah photoNo unik.
  // Template lama tanpa photoNo: photoNo = urutan kotak (perilaku lama).
  function getPhotoNo(ph, idx) {
    const n = Math.round(Number(ph?.photoNo));
    return Number.isFinite(n) && n >= 1 ? n : idx + 1;
  }

  function getShotLayout(template) {
    const phs = Array.isArray(template?.placeholders) ? template.placeholders : [];
    const nos = phs.map((ph, i) => getPhotoNo(ph, i));
    const distinct = [...new Set(nos)].sort((a, b) => a - b);
    const phShot = nos.map((n) => distinct.indexOf(n));
    const shotPrimaryPh = distinct.map((n) => nos.indexOf(n));
    return { shotCount: distinct.length, phShot, shotPrimaryPh, photoNos: nos };
  }

  function loadImage(src) {
    if (!src) return Promise.resolve(null);
    if (imageCache.has(src)) return Promise.resolve(imageCache.get(src));

    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        imageCache.set(src, img);
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function buildFilterString(filterObj, brightness = 100, contrast = 100) {
    const parts = [];
    if (filterObj && filterObj.css && filterObj.css !== 'none') {
      parts.push(filterObj.css);
    }
    if (brightness !== 100) parts.push(`brightness(${brightness / 100})`);
    if (contrast !== 100) parts.push(`contrast(${contrast / 100})`);
    return parts.length ? parts.join(' ') : 'none';
  }

  function drawFittedImage(ctx, img, x, y, w, h, fitMode = 'cover', offset = { x: 50, y: 50 }) {
    const imgRatio = img.width / img.height;
    const boxRatio = w / h;
    let drawW = w;
    let drawH = h;
    let offsetX = x;
    let offsetY = y;

    if (fitMode === 'contain') {
      if (imgRatio > boxRatio) {
        drawW = w;
        drawH = w / imgRatio;
        offsetY = y + (h - drawH) / 2;
      } else {
        drawH = h;
        drawW = h * imgRatio;
        offsetX = x + (w - drawW) / 2;
      }
      ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
      return;
    }

    // Cover mode with custom crop pan offset (0..100%)
    const pctX = Math.max(0, Math.min(100, Number(offset?.x ?? 50))) / 100;
    const pctY = Math.max(0, Math.min(100, Number(offset?.y ?? 50))) / 100;

    if (imgRatio > boxRatio) {
      drawH = h;
      drawW = h * imgRatio;
      offsetX = x - (drawW - w) * pctX;
    } else {
      drawW = w;
      drawH = w / imgRatio;
      offsetY = y - (drawH - h) * pctY;
    }

    ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
  }

  async function renderTemplateComposition(canvas, options) {
    const {
      template,
      filter = null,
      brightness = 100,
      contrast = 100,
      slotDataUrls = [],
      slotOffsets = [],
      scale = 1,
      showPlaceholderGuides = false,
      stickers = [],
    } = options;

    if (!template) return;

    const cw = Math.max(100, Math.round((Number(template.canvasWidth) || 1200) * scale));
    const ch = Math.max(100, Math.round((Number(template.canvasHeight) || 1800) * scale));
    canvas.width = cw;
    canvas.height = ch;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = template.backgroundColor || '#ffffff';
    ctx.fillRect(0, 0, cw, ch);

    const bgImg = template.backgroundDataUrl ? await loadImage(template.backgroundDataUrl) : null;
    if (bgImg && !template.backgroundAbovePhotos) {
      ctx.drawImage(bgImg, 0, 0, cw, ch);
    }

    const placeholders = Array.isArray(template.placeholders) ? [...template.placeholders] : [];
    const ordered = placeholders
      .map((ph, originalIdx) => ({ ph, originalIdx }))
      .sort((a, b) => (a.ph.zIndex ?? a.originalIdx) - (b.ph.zIndex ?? b.originalIdx));

    const loadedPhotos = await Promise.all(slotDataUrls.map((url) => loadImage(url)));
    const { phShot } = getShotLayout(template);
    const filterStr = buildFilterString(filter, brightness, contrast);

    for (const { ph, originalIdx } of ordered) {
      if (ph.visible === false) continue;

      const x = (Number(ph.x) || 0) * scale;
      const y = (Number(ph.y) || 0) * scale;
      const w = Math.max(10, (Number(ph.width) || 300) * scale);
      const h = Math.max(10, (Number(ph.height) || 300) * scale);
      const rotRad = ((Number(ph.rotation) || 0) * Math.PI) / 180;

      ctx.save();
      ctx.translate(x + w / 2, y + h / 2);
      ctx.rotate(rotRad);
      ctx.beginPath();
      ctx.rect(-w / 2, -h / 2, w, h);
      ctx.clip();

      const shotIdx = phShot[originalIdx];
      const img = loadedPhotos[shotIdx];
      if (img) {
        ctx.filter = filterStr;
        drawFittedImage(ctx, img, -w / 2, -h / 2, w, h, ph.fitMode || 'cover', slotOffsets[shotIdx]);
      } else {
        ctx.fillStyle = 'rgba(28, 25, 23, 0.12)';
        ctx.fillRect(-w / 2, -h / 2, w, h);
        if (showPlaceholderGuides) {
          ctx.strokeStyle = 'rgba(200, 157, 92, 0.9)';
          ctx.lineWidth = Math.max(1.5, 3 * scale);
          ctx.strokeRect(-w / 2, -h / 2, w, h);
        }
        ctx.fillStyle = 'rgba(28, 25, 23, 0.55)';
        ctx.font = `700 ${Math.max(12, Math.round(28 * scale))}px "Segoe UI", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`Foto ${(phShot[originalIdx] ?? originalIdx) + 1}`, 0, 0);
      }

      ctx.restore();
    }

    if (bgImg && template.backgroundAbovePhotos) {
      ctx.drawImage(bgImg, 0, 0, cw, ch);
    }

    // Stiker: koordinat dalam piksel kanvas template (x,y = titik tengah, size = lebar)
    if (Array.isArray(stickers) && stickers.length) {
      const imgs = await Promise.all(stickers.map((s) => loadImage(s.src)));
      stickers.forEach((s, i) => {
        const img = imgs[i];
        if (!img) return;
        const w = (Number(s.size) || 200) * scale;
        const h = w * ((img.naturalHeight || img.height || 1) / (img.naturalWidth || img.width || 1));
        ctx.save();
        ctx.translate((Number(s.x) || 0) * scale, (Number(s.y) || 0) * scale);
        ctx.rotate(((Number(s.rotation) || 0) * Math.PI) / 180);
        if (s.flip) ctx.scale(-1, 1);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        ctx.restore();
      });
    }
  }

  // 1) LIVE PHOTO GIF: motion inside every placeholder slot of the custom template
  async function generateLivePhotoGifDataUrl(options) {
    const { template, slotDataUrls, slotBursts } = options;
    if (!template || !Array.isArray(template.placeholders) || template.placeholders.length === 0) {
      return null;
    }

    const targetW = 540;
    const scale = targetW / (Number(template.canvasWidth) || 1200);
    const tempCanvas = document.createElement('canvas');

    const hasBursts =
      Array.isArray(slotBursts) &&
      slotBursts.some((arr) => Array.isArray(arr) && arr.length > 1);

    const frameSets = [];
    if (hasBursts) {
      const maxLen = Math.max(...slotBursts.map((b) => (b ? b.length : 1)));
      const seq = [];
      for (let i = 0; i < maxLen; i++) seq.push(i);
      for (let i = maxLen - 2; i >= 1; i--) seq.push(i);

      for (const frameIdx of seq) {
        frameSets.push(
          slotDataUrls.map((finalUrl, slotIdx) => {
            const burst = slotBursts[slotIdx];
            if (burst && burst.length > 0) {
              return burst[Math.min(frameIdx, burst.length - 1)];
            }
            return finalUrl;
          })
        );
      }
    } else {
      const count = slotDataUrls.length;
      for (let step = 1; step <= count; step++) {
        frameSets.push(slotDataUrls.map((url, idx) => (idx < step ? url : null)));
      }
      frameSets.push(slotDataUrls);
    }

    const rgbaFrames = [];
    for (const urls of frameSets) {
      await renderTemplateComposition(tempCanvas, {
        ...options,
        slotDataUrls: urls,
        scale,
      });
      const ctx = tempCanvas.getContext('2d', { willReadFrequently: true });
      const imgData = ctx.getImageData(0, 0, tempCanvas.width, tempCanvas.height);
      rgbaFrames.push(Array.from(imgData.data));
    }

    return window.lumibooth.encodeGif({
      width: tempCanvas.width,
      height: tempCanvas.height,
      frames: rgbaFrames,
      delayMs: hasBursts ? 140 : 450,
    });
  }

  // 2) ANIMASI GIF (SLIDESHOW): sequential full-frame pose slideshow (Photo 1 -> 2 -> 3...)
  async function generateSlideshowGifDataUrl({
    slotDataUrls,
    slotOffsets = [],
    filter = null,
    brightness = 100,
    contrast = 100,
    accentColor = '#c89d5c',
    eventTitle = '',
  }) {
    const validPhotos = (slotDataUrls || []).filter(Boolean);
    if (validPhotos.length === 0) return null;

    const size = 540;
    const pad = 24;
    const footer = eventTitle ? 48 : 24;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const filterStr = buildFilterString(filter, brightness, contrast);

    const rgbaFrames = [];
    for (let i = 0; i < validPhotos.length; i++) {
      const img = await loadImage(validPhotos[i]);
      if (!img) continue;

      ctx.fillStyle = '#14161a';
      ctx.fillRect(0, 0, size, size);

      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(10, 10, size - 20, size - 20);

      ctx.save();
      ctx.filter = filterStr;
      drawFittedImage(ctx, img, pad, pad, size - pad * 2, size - pad - footer, 'cover', slotOffsets[i]);
      ctx.restore();

      if (eventTitle) {
        ctx.save();
        ctx.fillStyle = '#f5f2eb';
        ctx.font = '600 15px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(eventTitle.toUpperCase(), size / 2, size - footer / 2 + 2, size - pad * 2);
        ctx.restore();
      }

      const imgData = ctx.getImageData(0, 0, size, size);
      rgbaFrames.push(Array.from(imgData.data));
    }

    if (rgbaFrames.length === 0) return null;

    return window.lumibooth.encodeGif({
      width: size,
      height: size,
      frames: rgbaFrames,
      delayMs: 650,
    });
  }

  // BOOMERANG GIF: frame direkam maju lalu mundur (ping-pong), dengan bingkai & judul event
  async function generateBoomerangGifDataUrl({
    frames,
    filter = null,
    brightness = 100,
    contrast = 100,
    accentColor = '#c89d5c',
    eventTitle = '',
  }) {
    const list = (frames || []).filter(Boolean);
    if (list.length < 2) return null;
    const imgs = (await Promise.all(list.map((u) => loadImage(u)))).filter(Boolean);
    if (imgs.length < 2) return null;

    const W = 400;
    const pad = 16;
    const footer = eventTitle ? 40 : 16;
    const innerW = W - pad * 2;
    const innerH = Math.round(innerW * ((imgs[0].height || 5) / (imgs[0].width || 4)));
    const H = pad + innerH + footer;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const filterStr = buildFilterString(filter, brightness, contrast);

    const order = [];
    for (let i = 0; i < imgs.length; i++) order.push(i);
    for (let i = imgs.length - 2; i >= 1; i--) order.push(i);

    const rgbaFrames = [];
    for (const i of order) {
      ctx.fillStyle = '#14161a';
      ctx.fillRect(0, 0, W, H);
      ctx.save();
      ctx.filter = filterStr;
      ctx.drawImage(imgs[i], pad, pad, innerW, innerH);
      ctx.restore();
      ctx.strokeStyle = accentColor;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pad - 5, pad - 5, innerW + 10, innerH + 10);
      if (eventTitle) {
        ctx.fillStyle = '#f5f2eb';
        ctx.font = '600 14px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(eventTitle.toUpperCase(), W / 2, H - footer / 2 + 2, W - pad * 2);
      }
      const data = ctx.getImageData(0, 0, W, H).data;
      rgbaFrames.push(new Uint8Array(data.buffer.slice(0)));
    }

    return window.lumibooth.encodeGif({ width: W, height: H, frames: rgbaFrames, delayMs: 70 });
  }

  return {
    generateBoomerangGifDataUrl,
    getShotLayout,
    getPhotoNo,
    loadImage,
    renderTemplateComposition,
    generateLivePhotoGifDataUrl,
    generateSlideshowGifDataUrl,
  };
})();
