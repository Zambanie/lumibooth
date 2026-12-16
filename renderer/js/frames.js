window.BoothPresets = {
  CANVAS_PRESETS: [
    { id: '4r-portrait', name: '4R Portrait (4×6")', width: 1200, height: 1800 },
    { id: '4r-landscape', name: '4R Landscape (6×4")', width: 1800, height: 1200 },
    { id: '2x6-strip', name: '2×6 Strip (2×6")', width: 600, height: 1800 },
    { id: '2r-portrait', name: '2R Portrait (2.5×3.5")', width: 750, height: 1050 },
    { id: 'square', name: 'Square (4×4")', width: 1200, height: 1200 },
  ],

  POSE_PROMPTS: [
    { title: 'Pose 01 — Klasik', hint: 'Tatap lensa dengan senyum tenang & bahu tegak.' },
    { title: 'Pose 02 — Candid', hint: 'Saling menoleh atau tertawa ringan bersama.' },
    { title: 'Pose 03 — Ekspresi', hint: 'Gaya bebas, pegang properti atau rapikan jas.' },
    { title: 'Pose 04 — Dekat', hint: 'Merapat ke tengah bingkai, pose hangat.' },
    { title: 'Pose 05 — Editorial', hint: 'Pose samping atau tangan di saku, natural.' },
    { title: 'Pose 06 — Finale', hint: 'Tutup sesi dengan senyum paling lepas.' },
  ],

  FILTERS: [
    { id: 'none', name: 'Natural', css: 'none', swatch: 'linear-gradient(135deg, #ede6db, #d8cfc0)' },
    { id: 'korean_glow', name: 'Bridal Glow', css: 'brightness(1.06) contrast(0.96) saturate(1.04)', swatch: 'linear-gradient(135deg, #faf4ec, #eedfd9)' },
    { id: 'champagne_warm', name: 'Warm Champagne', css: 'brightness(1.04) saturate(1.06) sepia(0.12) contrast(0.99)', swatch: 'linear-gradient(135deg, #f3e5cd, #d7b98b)' },
    { id: 'bw', name: 'Timeless B&W', css: 'grayscale(100%) contrast(1.18) brightness(1.03)', swatch: 'linear-gradient(135deg, #3a3836, #171513)' },
    { id: 'vintage', name: 'Fine Art Film', css: 'sepia(0.22) contrast(1.07) brightness(0.99) saturate(0.92)', swatch: 'linear-gradient(135deg, #c9b59b, #8b7359)' },
    { id: 'cool_film', name: 'Editorial Cool', css: 'contrast(1.06) saturate(0.88) hue-rotate(-5deg) brightness(1.03)', swatch: 'linear-gradient(135deg, #cbd5e1, #94a3b8)' },
  ],

  createSamplePortraitDataUrl(index = 0) {
    const palettes = [
      ['#e7ddd1', '#9d8267'],
      ['#d9dfe5', '#586778'],
      ['#e5d9dc', '#8b5e6b'],
      ['#dce3dc', '#58715b'],
    ];
    const [bg, fg] = palettes[index % palettes.length];
    const c = document.createElement('canvas');
    c.width = 600;
    c.height = 450;
    const ctx = c.getContext('2d');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 600, 450);

    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.35;
    ctx.beginPath();
    ctx.arc(300, 170, 72, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(300, 390, 145, 130, 0, Math.PI, 0, false);
    ctx.fill();

    ctx.globalAlpha = 0.8;
    ctx.font = '700 28px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`SAMPLE PHOTO #${index + 1}`, 300, 60);
    return c.toDataURL('image/png');
  },
};
