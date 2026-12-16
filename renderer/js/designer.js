window.TemplateDesigner = (() => {
  const { CANVAS_PRESETS, createSamplePortraitDataUrl } = window.BoothPresets;
  const $ = (id) => document.getElementById(id);

  let workingTemplate = null;
  let currentEventDefaults = {
    sessionPrice: 20000,
    includedPrints: 1,
    printSize: '4R',
    extraPrintPrice: 15000,
  };
  let selectedPhId = null;
  let zoom = 0.38;
  let history = [];
  let historyIdx = -1;
  let onSaveCallback = null;
  let onCancelCallback = null;
  let initialized = false;

  // Deep clone tanpa JSON.stringify: string (mis. backgroundDataUrl base64 berukuran MB)
  // dibagi per referensi, jadi snapshot undo/redo tidak menggandakan gambar ke memori.
  function cloneTpl(value) {
    if (Array.isArray(value)) return value.map(cloneTpl);
    if (value && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value)) out[key] = cloneTpl(value[key]);
      return out;
    }
    return value;
  }

  function roundVal(n) {
    return Math.round(n * 100) / 100;
  }

  function pushHistory() {
    const snap = cloneTpl(workingTemplate);
    history = history.slice(0, historyIdx + 1);
    history.push(snap);
    if (history.length > 50) history.shift();
    historyIdx = history.length - 1;
    updateUndoRedoButtons();
  }

  let historyTimer = null;
  function pushHistoryDebounced(delay = 300) {
    clearTimeout(historyTimer);
    historyTimer = setTimeout(() => {
      historyTimer = null;
      pushHistory();
    }, delay);
  }
  function flushPendingHistory() {
    if (!historyTimer) return;
    clearTimeout(historyTimer);
    historyTimer = null;
    pushHistory();
  }

  function updateUndoRedoButtons() {
    $('btn-des-undo').disabled = historyIdx <= 0;
    $('btn-des-redo').disabled = historyIdx >= history.length - 1;
  }

  function undo() {
    flushPendingHistory();
    if (historyIdx <= 0) return;
    historyIdx -= 1;
    workingTemplate = cloneTpl(history[historyIdx]);
    if (!workingTemplate.placeholders.some((p) => p.id === selectedPhId)) {
      selectedPhId = workingTemplate.placeholders[0]?.id || null;
    }
    syncAllUI();
    updateUndoRedoButtons();
  }

  function redo() {
    flushPendingHistory();
    if (historyIdx >= history.length - 1) return;
    historyIdx += 1;
    workingTemplate = cloneTpl(history[historyIdx]);
    if (!workingTemplate.placeholders.some((p) => p.id === selectedPhId)) {
      selectedPhId = workingTemplate.placeholders[0]?.id || null;
    }
    syncAllUI();
    updateUndoRedoButtons();
  }

  function open({ template, eventDefaults, onSave, onCancel }) {
    initOnce();
    onSaveCallback = onSave;
    onCancelCallback = onCancel;
    currentEventDefaults = {
      sessionPrice: Number(eventDefaults?.sessionPrice ?? 20000),
      includedPrints: Number(eventDefaults?.includedPrints ?? 1),
      printSize: eventDefaults?.printSize || '4R',
      extraPrintPrice: Number(eventDefaults?.extraPrintPrice ?? 15000),
    };

    const base = template
      ? cloneTpl(template)
      : {
          id: `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
          name: 'Template Baru',
          canvasWidth: 1200,
          canvasHeight: 1800,
          backgroundColor: '#ffffff',
          backgroundDataUrl: '',
          backgroundAbovePhotos: false,
          pricing: {
            mode: 'default',
            sessionPrice: currentEventDefaults.sessionPrice,
            includedPrints: currentEventDefaults.includedPrints,
            printSize: currentEventDefaults.printSize,
            extraPrintPrice: currentEventDefaults.extraPrintPrice,
          },
          placeholders: [
            { id: 'ph-1', x: 100, y: 120, width: 480, height: 640, rotation: 0, fitMode: 'cover', zIndex: 0, visible: true },
            { id: 'ph-2', x: 620, y: 120, width: 480, height: 640, rotation: 0, fitMode: 'cover', zIndex: 1, visible: true },
          ],
        };

    if (!base.pricing) {
      base.pricing = {
        mode: 'default',
        sessionPrice: currentEventDefaults.sessionPrice,
        includedPrints: currentEventDefaults.includedPrints,
        printSize: currentEventDefaults.printSize,
        extraPrintPrice: currentEventDefaults.extraPrintPrice,
      };
    }

    workingTemplate = base;
    selectedPhId = workingTemplate.placeholders[0]?.id || null;
    clearTimeout(historyTimer);
    historyTimer = null;
    history = [];
    historyIdx = -1;
    pushHistory();
    fitZoom();
    syncAllUI();
  }

  function fitZoom() {
    const vp = $('des-viewport');
    const vw = (vp.clientWidth || 720) - 80;
    const vh = (vp.clientHeight || 560) - 80;
    const zw = vw / (workingTemplate.canvasWidth || 1200);
    const zh = vh / (workingTemplate.canvasHeight || 1800);
    zoom = Math.max(0.15, Math.min(1.2, Math.min(zw, zh)));
    applyArtboardScale();
  }

  function applyArtboardScale() {
    const board = $('des-artboard');
    board.style.width = `${Math.round(workingTemplate.canvasWidth * zoom)}px`;
    board.style.height = `${Math.round(workingTemplate.canvasHeight * zoom)}px`;
    $('des-zoom-label').textContent = `${Math.round(zoom * 100)}%`;
  }

  function syncAllUI() {
    $('des-template-name').value = workingTemplate.name || '';
    $('des-canvas-w').value = String(workingTemplate.canvasWidth);
    $('des-canvas-h').value = String(workingTemplate.canvasHeight);
    $('des-bg-color').value = workingTemplate.backgroundColor || '#ffffff';
    $('des-bg-above').checked = Boolean(workingTemplate.backgroundAbovePhotos);
    $('btn-des-clear-bg').classList.toggle('hidden', !workingTemplate.backgroundDataUrl);

    const matchedPreset = CANVAS_PRESETS.find(
      (p) => p.width === workingTemplate.canvasWidth && p.height === workingTemplate.canvasHeight
    );
    $('des-canvas-preset').value = matchedPreset ? matchedPreset.id : 'custom';

    syncPricingInspectorUI();
    applyArtboardScale();
    renderBackgroundCanvas();
    renderPlaceholdersLayer();
    renderInspector();
    renderLayersList();
  }

  function syncPricingInspectorUI() {
    const p = workingTemplate.pricing || { mode: 'default' };
    const isCustom = p.mode === 'custom';
    $('des-pricing-mode').value = isCustom ? 'custom' : 'default';

    $('des-price-session').value = String(isCustom ? p.sessionPrice : currentEventDefaults.sessionPrice);
    $('des-price-included').value = String(isCustom ? p.includedPrints : currentEventDefaults.includedPrints);
    $('des-price-size').value = isCustom ? p.printSize : currentEventDefaults.printSize;
    $('des-price-extra').value = String(isCustom ? p.extraPrintPrice : currentEventDefaults.extraPrintPrice);

    ['des-price-session', 'des-price-included', 'des-price-size', 'des-price-extra'].forEach((id) => {
      $(id).disabled = !isCustom;
    });
  }

  let bgRenderToken = 0;
  async function renderBackgroundCanvas() {
    const token = ++bgRenderToken;
    const canvas = $('des-bg-canvas');
    canvas.width = workingTemplate.canvasWidth;
    canvas.height = workingTemplate.canvasHeight;
    const ctx = canvas.getContext('2d');

    ctx.fillStyle = workingTemplate.backgroundColor || '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    if (workingTemplate.backgroundDataUrl) {
      const img = await window.BoothRenderer.loadImage(workingTemplate.backgroundDataUrl);
      if (token !== bgRenderToken) return; // sudah ada render yang lebih baru
      if (img) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      }
    }
  }

  function applyBoxElementGeometry(box, ph) {
    box.style.left = `${(ph.x / workingTemplate.canvasWidth) * 100}%`;
    box.style.top = `${(ph.y / workingTemplate.canvasHeight) * 100}%`;
    box.style.width = `${(ph.width / workingTemplate.canvasWidth) * 100}%`;
    box.style.height = `${(ph.height / workingTemplate.canvasHeight) * 100}%`;
    box.style.transform = `rotate(${ph.rotation || 0}deg)`;
  }

  function getBoxElementById(phId) {
    return $('des-placeholders-layer').querySelector(`[data-ph-id="${phId}"]`);
  }

  function updateSelectionStateOnly() {
    $('des-placeholders-layer')
      .querySelectorAll('.des-ph-box')
      .forEach((el) => el.classList.toggle('selected', el.dataset.phId === selectedPhId));

    $('des-layers-list')
      .querySelectorAll('.layer-item[data-ph-id]')
      .forEach((el) => el.classList.toggle('selected', el.dataset.phId === selectedPhId));
  }

  function renderPlaceholdersLayer() {
    const layer = $('des-placeholders-layer');
    layer.innerHTML = '';

    const ordered = [...workingTemplate.placeholders]
      .map((ph, idx) => ({ ph, idx }))
      .sort((a, b) => (a.ph.zIndex ?? a.idx) - (b.ph.zIndex ?? b.idx));

    ordered.forEach(({ ph, idx }) => {
      if (ph.visible === false) return;

      const box = document.createElement('div');
      box.className = `des-ph-box ${ph.id === selectedPhId ? 'selected' : ''}`;
      box.dataset.phId = ph.id;
      box.style.zIndex = String((ph.zIndex ?? idx) + 1);
      applyBoxElementGeometry(box, ph);

      box.innerHTML = `
        <span class="des-ph-label">Foto ${photoNoOf(ph, idx)}</span>
        <div class="des-handle nw" data-dir="nw"></div>
        <div class="des-handle n" data-dir="n"></div>
        <div class="des-handle ne" data-dir="ne"></div>
        <div class="des-handle e" data-dir="e"></div>
        <div class="des-handle se" data-dir="se"></div>
        <div class="des-handle s" data-dir="s"></div>
        <div class="des-handle sw" data-dir="sw"></div>
        <div class="des-handle w" data-dir="w"></div>
      `;

      box.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        e.preventDefault();

        // Update selection classes WITHOUT destroying DOM nodes (prevents orphaned `box` reference!)
        selectedPhId = ph.id;
        updateSelectionStateOnly();
        renderInspector();

        const handleDir = e.target.dataset.dir || '';
        const startX = e.clientX;
        const startY = e.clientY;
        const orig = { x: ph.x, y: ph.y, width: ph.width, height: ph.height, rotation: ph.rotation || 0 };
        let changed = false;
        let rafPending = false;
        let lastPos = null;

        if (typeof box.setPointerCapture === 'function') {
          try {
            box.setPointerCapture(e.pointerId);
          } catch (_) {}
        }

        const applyPointerMove = (clientX, clientY) => {
          const dx = (clientX - startX) / zoom;
          const dy = (clientY - startY) / zoom;
          if (Math.abs(dx) > 0.1 || Math.abs(dy) > 0.1) changed = true;

          if (!handleDir) {
            ph.x = roundVal(orig.x + dx);
            ph.y = roundVal(orig.y + dy);
          } else {
            const rad = ((orig.rotation || 0) * Math.PI) / 180;
            const cos = Math.cos(rad);
            const sin = Math.sin(rad);
            // Project drag delta into box's local coordinate axes
            const ldx = dx * cos + dy * sin;
            const ldy = -dx * sin + dy * cos;

            let dl = 0;
            let dr = 0;
            let dt = 0;
            let db = 0;
            if (handleDir.includes('e')) dr = ldx;
            if (handleDir.includes('w')) dl = ldx;
            if (handleDir.includes('s')) db = ldy;
            if (handleDir.includes('n')) dt = ldy;

            let nw = orig.width + dr - dl;
            let nh = orig.height + db - dt;

            if (nw < 20) {
              if (handleDir.includes('w')) dl = orig.width - 20;
              nw = 20;
            }
            if (nh < 20) {
              if (handleDir.includes('n')) dt = orig.height - 20;
              nh = 20;
            }

            // Shift of local center in local coords, rotated back to world coords
            const localCxShift = (dl + dr) / 2;
            const localCyShift = (dt + db) / 2;
            const worldCxShift = localCxShift * cos - localCyShift * sin;
            const worldCyShift = localCxShift * sin + localCyShift * cos;

            const origCx = orig.x + orig.width / 2;
            const origCy = orig.y + orig.height / 2;
            const newCx = origCx + worldCxShift;
            const newCy = origCy + worldCyShift;

            ph.width = roundVal(nw);
            ph.height = roundVal(nh);
            ph.x = roundVal(newCx - nw / 2);
            ph.y = roundVal(newCy - nh / 2);
          }

          applyBoxElementGeometry(box, ph);
          renderInspector();
        };

        const onMove = (ev) => {
          lastPos = { x: ev.clientX, y: ev.clientY };
          if (rafPending) return;
          rafPending = true;
          requestAnimationFrame(() => {
            rafPending = false;
            if (lastPos) applyPointerMove(lastPos.x, lastPos.y);
          });
        };

        const onUp = (ev) => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          if (lastPos) applyPointerMove(lastPos.x, lastPos.y);
          lastPos = null;
          if (typeof box.releasePointerCapture === 'function') {
            try {
              box.releasePointerCapture(ev.pointerId);
            } catch (_) {}
          }
          if (changed) {
            pushHistory();
            renderLayersList();
          }
        };

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
      });

      layer.appendChild(box);
    });
  }

  function getSelectedPh() {
    return workingTemplate.placeholders.find((p) => p.id === selectedPhId) || null;
  }

  function renderInspector() {
    const ph = getSelectedPh();
    if (!ph) {
      $('des-prop-empty').classList.remove('hidden');
      $('des-prop-form').classList.add('hidden');
      return;
    }
    $('des-prop-empty').classList.add('hidden');
    $('des-prop-form').classList.remove('hidden');

    const active = document.activeElement;
    if (active !== $('prop-x')) $('prop-x').value = String(roundVal(ph.x));
    if (active !== $('prop-y')) $('prop-y').value = String(roundVal(ph.y));
    if (active !== $('prop-w')) $('prop-w').value = String(roundVal(ph.width));
    if (active !== $('prop-h')) $('prop-h').value = String(roundVal(ph.height));
    if (active !== $('prop-rot-num')) $('prop-rot-num').value = String(roundVal(ph.rotation || 0));
    if (active !== $('prop-rot')) $('prop-rot').value = String(roundVal(ph.rotation || 0));
    $('prop-fit').value = ph.fitMode || 'cover';

    const orderSel = $('prop-order');
    const max = Math.max(workingTemplate.placeholders.length, ...workingTemplate.placeholders.map((p, i) => photoNoOf(p, i)));
    if (orderSel.options.length !== max) {
      orderSel.innerHTML = '';
      for (let n = 1; n <= max; n++) {
        const opt = document.createElement('option');
        opt.value = String(n);
        opt.textContent = `Foto ke-${n}`;
        orderSel.appendChild(opt);
      }
    }
    const idx = workingTemplate.placeholders.findIndex((p) => p.id === ph.id);
    orderSel.value = String(photoNoOf(ph, idx));
    const { shotCount } = window.BoothRenderer.getShotLayout(workingTemplate);
    $('prop-order-hint').textContent = `Customer akan jepret ${shotCount}x untuk template ini.`;
  }

  function photoNoOf(ph, idx) {
    return window.BoothRenderer.getPhotoNo(ph, idx);
  }

  // Simpan photoNo eksplisit di semua kotak supaya template lama tidak berubah urutannya
  function materializePhotoNos() {
    workingTemplate.placeholders.forEach((p, i) => {
      p.photoNo = photoNoOf(p, i);
    });
  }

  function setSelectedPhotoNo(n) {
    const ph = getSelectedPh();
    if (!ph || !Number.isFinite(n) || n < 1) return;
    materializePhotoNos();
    ph.photoNo = n;
    pushHistory();
    syncAllUI();
  }

  function renderLayersList() {
    const list = $('des-layers-list');
    list.innerHTML = '';

    const ordered = [...workingTemplate.placeholders]
      .map((ph, idx) => ({ ph, idx }))
      .sort((a, b) => (b.ph.zIndex ?? b.idx) - (a.ph.zIndex ?? a.idx));

    ordered.forEach(({ ph, idx }) => {
      const row = document.createElement('div');
      row.className = `layer-item ${ph.id === selectedPhId ? 'selected' : ''}`;
      row.dataset.phId = ph.id;
      row.innerHTML = `
        <span>Kotak ${idx + 1} · Foto ${photoNoOf(ph, idx)} (${Math.round(ph.width)}×${Math.round(ph.height)})</span>
        <button type="button" class="link-btn btn-vis">${ph.visible === false ? 'Tampil' : 'Sembunyi'}</button>
      `;
      row.addEventListener('click', (e) => {
        if (e.target.classList.contains('btn-vis')) {
          ph.visible = ph.visible === false;
          pushHistory();
          syncAllUI();
          return;
        }
        selectedPhId = ph.id;
        updateSelectionStateOnly();
        renderInspector();
      });
      list.appendChild(row);
    });

    const bgRow = document.createElement('div');
    bgRow.className = 'layer-item';
    bgRow.innerHTML = `<span>Background (${workingTemplate.backgroundAbovePhotos ? 'Overlay Atas' : 'Dasar'})</span>`;
    list.appendChild(bgRow);
  }

  function normalizeZIndices() {
    const sorted = [...workingTemplate.placeholders].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0));
    sorted.forEach((p, i) => {
      p.zIndex = i;
    });
  }

  function moveSelectedLayer(delta) {
    const ph = getSelectedPh();
    if (!ph) return;
    normalizeZIndices();
    const sorted = [...workingTemplate.placeholders].sort((a, b) => a.zIndex - b.zIndex);
    const curPos = sorted.findIndex((p) => p.id === ph.id);
    const targetPos = curPos + delta;
    if (targetPos < 0 || targetPos >= sorted.length) return;
    const other = sorted[targetPos];
    [ph.zIndex, other.zIndex] = [other.zIndex, ph.zIndex];
    pushHistory();
    syncAllUI();
  }

  function addPlaceholder() {
    const count = workingTemplate.placeholders.length;
    materializePhotoNos();
    const nextNo = Math.max(0, ...workingTemplate.placeholders.map((p) => p.photoNo)) + 1;
    const w = Math.round(workingTemplate.canvasWidth * 0.42);
    const h = Math.round(workingTemplate.canvasHeight * 0.34);
    const offset = (count % 5) * 36;
    const newPh = {
      id: `ph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      x: Math.round((workingTemplate.canvasWidth - w) / 2) + offset,
      y: Math.round((workingTemplate.canvasHeight - h) / 2) + offset,
      width: w,
      height: h,
      rotation: 0,
      fitMode: 'cover',
      zIndex: count,
      visible: true,
      photoNo: nextNo,
    };
    workingTemplate.placeholders.push(newPh);
    selectedPhId = newPh.id;
    pushHistory();
    syncAllUI();
  }

  function duplicateSelectedPlaceholder() {
    const ph = getSelectedPh();
    if (!ph) return;
    materializePhotoNos();
    const copy = {
      ...cloneTpl(ph),
      photoNo: Math.max(0, ...workingTemplate.placeholders.map((p) => p.photoNo)) + 1,
      id: `ph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      x: roundVal(ph.x + 30),
      y: roundVal(ph.y + 30),
      zIndex: workingTemplate.placeholders.length,
    };
    workingTemplate.placeholders.push(copy);
    selectedPhId = copy.id;
    pushHistory();
    syncAllUI();
  }

  function deleteSelectedPlaceholder() {
    if (!selectedPhId) return;
    workingTemplate.placeholders = workingTemplate.placeholders.filter((p) => p.id !== selectedPhId);
    selectedPhId = workingTemplate.placeholders[0]?.id || null;
    normalizeZIndices();
    pushHistory();
    syncAllUI();
  }

  async function openPreviewModal() {
    const samples = Array.from(
      { length: window.BoothRenderer.getShotLayout(workingTemplate).shotCount },
      (_, i) => createSamplePortraitDataUrl(i)
    );
    const canvas = $('tpl-preview-canvas');
    await window.BoothRenderer.renderTemplateComposition(canvas, {
      template: workingTemplate,
      slotDataUrls: samples,
      scale: Math.min(0.65, 900 / Math.max(workingTemplate.canvasWidth, workingTemplate.canvasHeight)),
      showPlaceholderGuides: true,
    });
    $('modal-tpl-preview').classList.remove('hidden');
  }

  function isTextInputFocused() {
    const el = document.activeElement;
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function initOnce() {
    if (initialized) return;
    initialized = true;

    const presetSel = $('des-canvas-preset');
    presetSel.innerHTML = '';
    CANVAS_PRESETS.forEach((p) => {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      presetSel.appendChild(opt);
    });
    const customOpt = document.createElement('option');
    customOpt.value = 'custom';
    customOpt.textContent = 'Custom Size';
    presetSel.appendChild(customOpt);

    presetSel.addEventListener('change', () => {
      const p = CANVAS_PRESETS.find((x) => x.id === presetSel.value);
      if (!p) return;
      workingTemplate.canvasWidth = p.width;
      workingTemplate.canvasHeight = p.height;
      pushHistory();
      fitZoom();
      syncAllUI();
    });

    $('des-template-name').addEventListener('input', (e) => {
      workingTemplate.name = e.target.value;
    });

    ['des-canvas-w', 'des-canvas-h'].forEach((id) => {
      $(id).addEventListener('change', () => {
        workingTemplate.canvasWidth = Math.max(200, Math.min(4000, Number($('des-canvas-w').value) || 1200));
        workingTemplate.canvasHeight = Math.max(200, Math.min(4000, Number($('des-canvas-h').value) || 1800));
        pushHistory();
        fitZoom();
        syncAllUI();
      });
    });

    $('des-bg-color').addEventListener('input', (e) => {
      workingTemplate.backgroundColor = e.target.value;
      renderBackgroundCanvas();
    });
    $('des-bg-color').addEventListener('change', () => pushHistory());

    $('des-bg-above').addEventListener('change', (e) => {
      workingTemplate.backgroundAbovePhotos = e.target.checked;
      pushHistory();
      renderLayersList();
    });

    $('btn-des-upload-bg').addEventListener('click', async () => {
      const picked = await window.lumibooth.chooseImageFile('Pilih Background / Desain Template');
      if (!picked) return;
      workingTemplate.backgroundDataUrl = picked.dataUrl;
      pushHistory();
      syncAllUI();
    });

    $('btn-des-clear-bg').addEventListener('click', () => {
      workingTemplate.backgroundDataUrl = '';
      pushHistory();
      syncAllUI();
    });

    $('btn-des-add-ph').addEventListener('click', addPlaceholder);
    $('btn-des-dup-ph').addEventListener('click', duplicateSelectedPlaceholder);
    $('btn-des-del-ph').addEventListener('click', deleteSelectedPlaceholder);

    $('btn-layer-up').addEventListener('click', () => moveSelectedLayer(1));
    $('btn-layer-down').addEventListener('click', () => moveSelectedLayer(-1));

    $('btn-des-undo').addEventListener('click', undo);
    $('btn-des-redo').addEventListener('click', redo);

    $('btn-des-zoom-in').addEventListener('click', () => {
      zoom = Math.min(1.5, zoom + 0.1);
      applyArtboardScale();
    });
    $('btn-des-zoom-out').addEventListener('click', () => {
      zoom = Math.max(0.15, zoom - 0.1);
      applyArtboardScale();
    });
    $('btn-des-zoom-fit').addEventListener('click', fitZoom);

    // Clicking empty canvas background keeps selection or deselects only if clicking viewport
    $('des-placeholders-layer').addEventListener('pointerdown', (e) => {
      if (e.target === $('des-placeholders-layer')) {
        // Blur active input so arrow keys work on canvas if clicked
        if (document.activeElement && document.activeElement.blur) {
          document.activeElement.blur();
        }
      }
    });

    // Live keyboard numeric & decimal input bindings for X, Y, Width, Height
    [
      ['prop-x', 'x', false],
      ['prop-y', 'y', false],
      ['prop-w', 'width', true],
      ['prop-h', 'height', true],
    ].forEach(([elId, key, isDimension]) => {
      const el = $(elId);
      el.addEventListener('input', () => {
        const ph = getSelectedPh();
        if (!ph) return;
        const raw = el.value.trim();
        if (raw === '' || raw === '-' || raw === '.') return;
        const parsed = parseFloat(raw);
        if (Number.isNaN(parsed)) return;
        ph[key] = isDimension ? Math.max(20, parsed) : parsed;
        const box = getBoxElementById(ph.id);
        if (box) applyBoxElementGeometry(box, ph);
      });
      el.addEventListener('change', () => {
        const ph = getSelectedPh();
        if (!ph) return;
        const parsed = parseFloat(el.value);
        if (!Number.isNaN(parsed)) {
          ph[key] = isDimension ? Math.max(20, parsed) : parsed;
        }
        const box = getBoxElementById(ph.id);
        if (box) applyBoxElementGeometry(box, ph);
        renderInspector();
        renderLayersList();
        pushHistory();
      });
    });

    // Synced Rotation Slider + Numeric Input
    $('prop-rot').addEventListener('input', (e) => {
      const ph = getSelectedPh();
      if (!ph) return;
      const val = parseFloat(e.target.value) || 0;
      ph.rotation = Math.max(-180, Math.min(180, val));
      $('prop-rot-num').value = String(roundVal(ph.rotation));
      const box = getBoxElementById(ph.id);
      if (box) applyBoxElementGeometry(box, ph);
    });
    $('prop-rot').addEventListener('change', () => pushHistory());

    $('prop-rot-num').addEventListener('input', (e) => {
      const ph = getSelectedPh();
      if (!ph) return;
      const raw = e.target.value.trim();
      if (raw === '' || raw === '-' || raw === '.') return;
      const parsed = parseFloat(raw);
      if (Number.isNaN(parsed)) return;
      ph.rotation = Math.max(-180, Math.min(180, parsed));
      $('prop-rot').value = String(ph.rotation);
      const box = getBoxElementById(ph.id);
      if (box) applyBoxElementGeometry(box, ph);
    });
    $('prop-rot-num').addEventListener('change', () => {
      renderInspector();
      pushHistory();
    });

    $('prop-order').addEventListener('change', (e) => {
      setSelectedPhotoNo(Number(e.target.value));
    });

    $('prop-fit').addEventListener('change', (e) => {
      const ph = getSelectedPh();
      if (!ph) return;
      ph.fitMode = e.target.value;
      pushHistory();
    });

    // Individual Template Pricing Bindings
    $('des-pricing-mode').addEventListener('change', (e) => {
      workingTemplate.pricing = workingTemplate.pricing || {};
      workingTemplate.pricing.mode = e.target.value === 'custom' ? 'custom' : 'default';
      if (workingTemplate.pricing.mode === 'custom') {
        workingTemplate.pricing.sessionPrice = workingTemplate.pricing.sessionPrice ?? currentEventDefaults.sessionPrice;
        workingTemplate.pricing.includedPrints = workingTemplate.pricing.includedPrints ?? currentEventDefaults.includedPrints;
        workingTemplate.pricing.printSize = workingTemplate.pricing.printSize || currentEventDefaults.printSize;
        workingTemplate.pricing.extraPrintPrice = workingTemplate.pricing.extraPrintPrice ?? currentEventDefaults.extraPrintPrice;
      }
      syncPricingInspectorUI();
      pushHistory();
    });

    [
      ['des-price-session', 'sessionPrice', 1000],
      ['des-price-included', 'includedPrints', 0],
      ['des-price-extra', 'extraPrintPrice', 0],
    ].forEach(([elId, key, minVal]) => {
      $(elId).addEventListener('input', () => {
        workingTemplate.pricing = workingTemplate.pricing || { mode: 'custom' };
        const val = parseFloat($(elId).value);
        if (!Number.isNaN(val)) {
          workingTemplate.pricing[key] = Math.max(minVal, Math.round(val));
        }
      });
      $(elId).addEventListener('change', () => pushHistory());
    });

    $('des-price-size').addEventListener('change', (e) => {
      workingTemplate.pricing = workingTemplate.pricing || { mode: 'custom' };
      workingTemplate.pricing.printSize = e.target.value;
      pushHistory();
    });

    // Keyboard shortcuts for arrow nudging, delete, undo/redo (safe against interfering with text inputs)
    window.addEventListener('keydown', (e) => {
      if (!$('screen-designer').classList.contains('active')) return;
      if (!$('modal-tpl-preview').classList.contains('hidden')) return;
      if (isTextInputFocused()) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }

      const ph = getSelectedPh();
      if (!ph) return;

      const step = e.shiftKey ? 10 : 1;
      let moved = false;
      if (e.key === 'ArrowLeft') {
        ph.x = roundVal(ph.x - step);
        moved = true;
      } else if (e.key === 'ArrowRight') {
        ph.x = roundVal(ph.x + step);
        moved = true;
      } else if (e.key === 'ArrowUp') {
        ph.y = roundVal(ph.y - step);
        moved = true;
      } else if (e.key === 'ArrowDown') {
        ph.y = roundVal(ph.y + step);
        moved = true;
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelectedPlaceholder();
        return;
      }

      if (moved) {
        e.preventDefault();
        const box = getBoxElementById(ph.id);
        if (box) applyBoxElementGeometry(box, ph);
        renderInspector();
        pushHistoryDebounced();
      }
    });

    $('btn-des-preview').addEventListener('click', openPreviewModal);
    $('btn-close-tpl-preview').addEventListener('click', () => $('modal-tpl-preview').classList.add('hidden'));

    $('btn-des-save').addEventListener('click', () => {
      workingTemplate.name = $('des-template-name').value.trim() || 'Template Tanpa Nama';
      if (workingTemplate.placeholders.length === 0) {
        alert('Tambahkan minimal 1 kotak foto sebelum menyimpan template.');
        return;
      }
      if (typeof onSaveCallback === 'function') {
        onSaveCallback(cloneTpl(workingTemplate));
      }
    });

    $('btn-des-back').addEventListener('click', () => {
      if (typeof onCancelCallback === 'function') onCancelCallback();
    });

    window.addEventListener('resize', () => {
      if (!$('screen-designer').classList.contains('active')) return;
      fitZoom();
    });
  }

  return { open };
})();
