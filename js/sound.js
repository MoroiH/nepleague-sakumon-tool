/* 効果音: Web Audio で合成（設定でユーザーの音声ファイルに差し替え可） */
(function () {
  let ctx = null;
  const buffers = {};
  function ac() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function master() {
    const c = ac();
    if (!c._m) { c._m = c.createGain(); c._m.gain.value = 0.9; c._m.connect(c.destination); }
    return c._m;
  }
  function tone(freq, start, dur, type = 'sine', gain = 0.3, flat = false) {
    const c = ac(), o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, start);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(gain, start + 0.008);
    if (flat) {
      g.gain.setValueAtTime(gain, start + dur - 0.03);
      g.gain.linearRampToValueAtTime(0.0001, start + dur);
    } else {
      g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    }
    o.connect(g).connect(master());
    o.start(start); o.stop(start + dur + 0.05);
  }
  const synth = {
    /* ピンポーン */
    correct() {
      const t = ac().currentTime + 0.01;
      [[1318.5, 0, 0.45], [1046.5, 0.17, 1.1]].forEach(([f, d, l]) => {
        tone(f, t + d, l, 'sine', 0.42);
        tone(f * 2, t + d, l * 0.5, 'sine', 0.07);
        tone(f * 3, t + d, l * 0.25, 'sine', 0.03);
      });
    },
    /* ブブー */
    wrong() {
      const t = ac().currentTime + 0.01;
      [0, 0.34].forEach((d) => {
        tone(130, t + d, 0.3, 'sawtooth', 0.22, true);
        tone(138, t + d, 0.3, 'square', 0.1, true);
      });
    },
    /* タイムアップ */
    timeup() {
      const t = ac().currentTime + 0.01;
      tone(220, t, 1.3, 'sawtooth', 0.2, true);
      tone(223, t, 1.3, 'square', 0.08, true);
      tone(110, t, 1.3, 'square', 0.08, true);
    },
    /* パーフェクト */
    perfect() {
      const t = ac().currentTime + 0.01;
      const n = [523.3, 659.3, 784, 1046.5, 784, 1046.5];
      const d = [0, 0.12, 0.24, 0.36, 0.56, 0.68];
      n.forEach((f, i) => { tone(f, t + d[i], 0.3, 'square', 0.1); tone(f, t + d[i], 0.35, 'triangle', 0.18); });
      [1046.5, 1318.5, 1568].forEach((f) => { tone(f, t + 0.85, 1.6, 'triangle', 0.16); tone(f / 2, t + 0.85, 1.6, 'square', 0.05); });
    },
    /* カウントダウン（残り5秒） */
    tick() { const t = ac().currentTime + 0.01; tone(880, t, 0.12, 'square', 0.08); },
  };
  async function loadCustom(name, dataURL) {
    delete buffers[name];
    if (!dataURL) return;
    try {
      const ab = await (await fetch(dataURL)).arrayBuffer();
      buffers[name] = await ac().decodeAudioData(ab);
    } catch (e) { console.warn('custom sound failed', name, e); }
  }
  async function loadAll() {
    const s = await Store.getSounds();
    await Promise.all(Object.keys(s).map((k) => loadCustom(k, s[k])));
  }
  function play(name) {
    try {
      if (buffers[name]) {
        const c = ac(), src = c.createBufferSource();
        src.buffer = buffers[name]; src.connect(master()); src.start();
      } else if (synth[name]) synth[name]();
    } catch (e) { console.warn(e); }
  }
  window.Sound = { play, loadCustom, loadAll, unlock: ac, names: ['correct', 'wrong', 'timeup', 'perfect'] };
})();
