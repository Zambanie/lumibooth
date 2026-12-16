// Stiker bawaan (SVG orisinal). Disimpan sebagai data URL supaya bisa digambar ke canvas.
window.BoothStickers = (() => {
  const svg = (w, h, body) =>
    `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`
    )}`;

  const bubble = (text, fill, ink) =>
    svg(
      320,
      200,
      `<path d="M40 20h240a30 30 0 0 1 30 30v80a30 30 0 0 1-30 30H120l-50 36 10-36H40a30 30 0 0 1-30-30V50a30 30 0 0 1 30-30z" fill="${fill}" stroke="#1f1a14" stroke-width="8" stroke-linejoin="round"/>
       <text x="160" y="108" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="58" fill="${ink}">${text}</text>`
    );

  const BUILTIN = [
    {
      id: 'heart',
      name: 'Hati',
      src: svg(240, 220, `<path d="M120 205C55 158 12 120 12 70 12 37 37 12 70 12c22 0 39 11 50 28 11-17 28-28 50-28 33 0 58 25 58 58 0 50-43 88-108 135z" fill="#ff6b8b" stroke="#1f1a14" stroke-width="10" stroke-linejoin="round"/><ellipse cx="72" cy="62" rx="20" ry="13" fill="#fff" opacity=".55" transform="rotate(-30 72 62)"/>`),
    },
    {
      id: 'star',
      name: 'Bintang',
      src: svg(240, 230, `<path d="M120 10l31 66 72 9-53 50 14 71-64-36-64 36 14-71-53-50 72-9z" fill="#ffd34d" stroke="#1f1a14" stroke-width="10" stroke-linejoin="round"/>`),
    },
    {
      id: 'sparkle',
      name: 'Kilau',
      src: svg(240, 240, `<path d="M120 8c10 62 30 92 112 112-82 20-102 50-112 112-10-62-30-92-112-112 82-20 102-50 112-112z" fill="#fff7d6" stroke="#1f1a14" stroke-width="9" stroke-linejoin="round"/><path d="M196 28c3 18 9 26 30 31-21 5-27 13-30 31-3-18-9-26-30-31 21-5 27-13 30-31z" fill="#ffd34d" stroke="#1f1a14" stroke-width="5"/>`),
    },
    {
      id: 'crown',
      name: 'Mahkota',
      src: svg(280, 200, `<path d="M20 170l-6-120 66 52 60-86 60 86 66-52-6 120z" fill="#ffcf3f" stroke="#1f1a14" stroke-width="10" stroke-linejoin="round"/><rect x="20" y="160" width="240" height="26" rx="6" fill="#f0a92c" stroke="#1f1a14" stroke-width="8"/><circle cx="140" cy="120" r="14" fill="#ff5c7a" stroke="#1f1a14" stroke-width="6"/><circle cx="80" cy="132" r="10" fill="#4fc3f7" stroke="#1f1a14" stroke-width="5"/><circle cx="200" cy="132" r="10" fill="#4fc3f7" stroke="#1f1a14" stroke-width="5"/>`),
    },
    {
      id: 'flower',
      name: 'Bunga',
      src: svg(240, 240, `<g stroke="#1f1a14" stroke-width="8">${[0, 72, 144, 216, 288]
        .map((a) => `<ellipse cx="120" cy="62" rx="38" ry="52" fill="#ffb3c7" transform="rotate(${a} 120 120)"/>`)
        .join('')}<circle cx="120" cy="120" r="34" fill="#ffd34d"/></g>`),
    },
    {
      id: 'smile',
      name: 'Senyum',
      src: svg(240, 240, `<circle cx="120" cy="120" r="108" fill="#ffd34d" stroke="#1f1a14" stroke-width="10"/><ellipse cx="84" cy="96" rx="12" ry="18" fill="#1f1a14"/><ellipse cx="156" cy="96" rx="12" ry="18" fill="#1f1a14"/><path d="M66 140q54 58 108 0" fill="none" stroke="#1f1a14" stroke-width="12" stroke-linecap="round"/><circle cx="58" cy="140" r="14" fill="#ff8fa3" opacity=".7"/><circle cx="182" cy="140" r="14" fill="#ff8fa3" opacity=".7"/>`),
    },
    {
      id: 'bow',
      name: 'Pita',
      src: svg(280, 180, `<g stroke="#1f1a14" stroke-width="9" stroke-linejoin="round"><path d="M140 90L30 20q-24 70 0 140z" fill="#ff7aa2"/><path d="M140 90L250 20q24 70 0 140z" fill="#ff7aa2"/><rect x="116" y="62" width="48" height="56" rx="14" fill="#ff4d84"/></g>`),
    },
    {
      id: 'lightning',
      name: 'Petir',
      src: svg(180, 260, `<path d="M110 8L20 150h60l-24 102 104-150h-62z" fill="#ffe14d" stroke="#1f1a14" stroke-width="10" stroke-linejoin="round"/>`),
    },
    { id: 'wow', name: 'WOW', src: bubble('WOW!', '#ffffff', '#ff4d84') },
    { id: 'love', name: 'LOVE', src: bubble('LOVE', '#ffd6e2', '#d6336c') },
    { id: 'yay', name: 'YAY', src: bubble('YAY!', '#fff3b0', '#1f1a14') },
    { id: 'omg', name: 'OMG', src: bubble('OMG', '#c9f2ff', '#1864ab') },
  ];

  return { BUILTIN };
})();
