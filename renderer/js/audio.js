window.BoothAudio = (() => {
  let ctx = null;

  function ensureCtx() {
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) ctx = new AudioCtx();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function playBeep(high = false) {
    const c = ensureCtx();
    if (!c) return;
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(high ? 1046 : 740, c.currentTime);
    gain.gain.setValueAtTime(0.001, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.16, c.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start();
    osc.stop(c.currentTime + 0.15);
  }

  function playShutter() {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;

    // Mechanical mirror slap + shutter release transient
    const bufferSize = Math.floor(c.sampleRate * 0.09);
    const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      const env = Math.exp(-i / (c.sampleRate * 0.018));
      data[i] = (Math.random() * 2 - 1) * env;
    }

    const noise = c.createBufferSource();
    noise.buffer = buffer;

    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.Q.setValueAtTime(1.1, now);

    const gain = c.createGain();
    gain.gain.setValueAtTime(0.55, now);
    gain.gain.exponentialRampToValueAtTime(0.01, now + 0.09);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    noise.start(now);

    // Subtle second curtain click 55ms later
    const osc = c.createOscillator();
    const g2 = c.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(320, now + 0.055);
    osc.frequency.exponentialRampToValueAtTime(110, now + 0.09);
    g2.gain.setValueAtTime(0.18, now + 0.055);
    g2.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
    osc.connect(g2);
    g2.connect(c.destination);
    osc.start(now + 0.055);
    osc.stop(now + 0.1);
  }

  return { playBeep, playShutter };
})();
