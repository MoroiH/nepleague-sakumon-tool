/* 効果音・BGM
   音源：Scratch「【Nep league】ファイブボンバー」（作者 prigon325）https://scratch.mit.edu/projects/720251423/
   元の WAV（48kHz・16bit・モノラル）を、48kHz のまま最高ビットレート 320kbps の mp3 にしたもの（sounds/）。
   Web Audio（48kHz）でそのまま再生します。トップページで、この PC だけ別の音声ファイルに差し替えることもできます */
(function () {
  const FILES = {
    correct: 'sounds/correct.mp3',      // 正解（ピンポン）
    wrong: 'sounds/wrong.mp3',          // 不正解（ブブー）
    intro: 'sounds/intro.mp3',          // 問題の1枚目（ready → Space のあと画面が動く音「ヴーン…ピーピー」。元は「新落下」）
    start: 'sounds/start.mp3',          // 問題スタート（ドン）
    bgm: 'sounds/bgm.mp3',              // 問題中の BGM（1周目）
    bgmLoop: 'sounds/bgm-loop.mp3',     // 問題中の BGM（2周目以降をくり返し）
    countdown: 'sounds/countdown.mp3',  // 残り5秒
    explosion: 'sounds/explosion.mp3',  // タイムアップ（爆発）
    gameover: 'sounds/gameover.mp3',    // タイムアップ（GAME OVER）
    clear: 'sounds/clear.mp3',          // 全問正解（CLEARED）
  };
  const LABELS = {
    correct: '正解（ピンポン）', wrong: '不正解（ブブー）', intro: '問題の1枚目（画面移動）', start: '問題スタート（ドン）', bgm: '問題中のBGM',
    countdown: '残り5秒（カウントダウン）', explosion: 'タイムアップ（爆発）', gameover: 'タイムアップ（GAME OVER）', clear: '全問正解（CLEARED）',
  };
  let ctx = null, master = null;
  const builtin = {}, custom = {}, loading = {};
  const active = new Set();
  const log = [];   // 鳴らした音の記録（動作確認用）
  let muted = false; // 発表者ビューのテレビ側ウィンドウは音を出さない（音は PC 側から）

  function ac() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      try { ctx = new AC({ sampleRate: 48000, latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
      master = ctx.createGain(); master.gain.value = 1; master.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }
  function loadBuiltin(name) {
    if (builtin[name]) return Promise.resolve(builtin[name]);
    if (!FILES[name]) return Promise.resolve(null);
    if (!loading[name]) {
      loading[name] = fetch(FILES[name])
        .then((r) => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); })
        .then((ab) => ac().decodeAudioData(ab))
        .then((b) => (builtin[name] = b))
        .catch((e) => { delete loading[name]; console.warn('sound load failed', name, e); return null; });
    }
    return loading[name];
  }
  const preload = (names) => Promise.all((names || Object.keys(FILES)).map(loadBuiltin));

  function startBuffer(buf, name, opt) {
    const c = ac(), src = c.createBufferSource(), g = c.createGain();
    src.buffer = buf; g.gain.value = opt.gain == null ? 1 : opt.gain;
    src.connect(g).connect(master);
    const off = Math.max(0, Math.min(opt.offset || 0, buf.duration - 0.01));
    src.start(c.currentTime + (opt.delay || 0), off);
    const h = { src, g, name };
    active.add(h); src.onended = () => active.delete(h);
    return h;
  }
  /* 効果音を鳴らす（読み込み中なら、読み込めしだい鳴らす。1.5 秒以上遅れるならやめる） */
  function play(name, opt = {}) {
    if (muted) return null;
    log.push({ name, t: Date.now(), offset: opt.offset || 0 });
    const buf = custom[name] || builtin[name];
    if (buf) return startBuffer(buf, name, opt);
    const t0 = Date.now();
    loadBuiltin(name).then((b) => { if (b && !custom[name] && Date.now() - t0 < 1500) startBuffer(b, name, opt); });
    return null;
  }
  function stopHandle(h, fade = 0.05) {
    active.delete(h);
    if (!h || !ctx) return;
    const t = ctx.currentTime, f = Math.max(0.01, fade);
    try {
      h.g.gain.cancelScheduledValues(t); h.g.gain.setValueAtTime(h.g.gain.value, t); h.g.gain.linearRampToValueAtTime(0, t + f);
      h.src.stop(t + f + 0.02);
    } catch (e) { /* already stopped */ }
  }
  function stopSound(name, fade) { [...active].forEach((h) => { if (h.name === name) stopHandle(h, fade); }); }

  /* ---- 問題中の BGM：1周目（bgm）→ 2周目以降（bgmLoop）を切れ目なくくり返す ---- */
  const bgm = { token: null, g: null, nodes: [] };
  const bgmEnabled = () => { try { return localStorage.getItem('nepq-bgm') !== 'off'; } catch (e) { return true; } };
  const bgmVolume = () => { try { const v = parseFloat(localStorage.getItem('nepq-bgm-vol')); return isNaN(v) ? 1 : Math.min(1, Math.max(0, v)); } catch (e) { return 1; } };
  async function bgmStart(opt = {}) {
    bgmStop(0);
    if (muted || (!opt.force && !bgmEnabled())) return false;   // force: 試聴（設定が OFF でも鳴らす）
    const token = {}; bgm.token = token;
    log.push({ name: 'bgm-start', t: Date.now() });
    const own = custom.bgm;
    const first = own || builtin.bgm || (await loadBuiltin('bgm'));
    if (bgm.token !== token || !first) return false;
    const c = ac(), g = c.createGain();
    g.gain.value = bgmVolume(); g.connect(master);
    bgm.g = g; bgm.nodes = [];
    const t0 = c.currentTime + 0.03;
    const s1 = c.createBufferSource(); s1.buffer = first; s1.connect(g);
    if (own) s1.loop = true;          // 差し替えた BGM はそれだけをくり返す
    s1.start(t0); bgm.nodes.push(s1);
    if (!own) {
      const end = t0 + first.duration;
      const loopIt = (lb) => {
        if (bgm.token !== token || !lb) return;
        const s2 = c.createBufferSource(); s2.buffer = lb; s2.loop = true; s2.connect(g);
        s2.start(Math.max(end, c.currentTime + 0.02)); bgm.nodes.push(s2);
      };
      if (builtin.bgmLoop) loopIt(builtin.bgmLoop); else loadBuiltin('bgmLoop').then(loopIt);
    }
    return true;
  }
  function bgmStop(fade = 0.3) {
    if (bgm.token) log.push({ name: 'bgm-stop', t: Date.now() });
    bgm.token = null;
    const g = bgm.g, nodes = bgm.nodes; bgm.g = null; bgm.nodes = [];
    if (!g || !ctx) return;
    const t = ctx.currentTime, f = Math.max(0.01, fade);
    g.gain.cancelScheduledValues(t); g.gain.setValueAtTime(g.gain.value, t); g.gain.linearRampToValueAtTime(0, t + f);
    nodes.forEach((n) => { try { n.stop(t + f + 0.03); } catch (e) { /* ignore */ } });
  }
  const bgmPlaying = () => !!bgm.token;
  function bgmSetVolume(v) {
    try { localStorage.setItem('nepq-bgm-vol', String(v)); } catch (e) { /* ignore */ }
    if (bgm.g && ctx) bgm.g.gain.setTargetAtTime(bgmVolume(), ctx.currentTime, 0.05);
  }
  function bgmSetEnabled(on) {
    try { localStorage.setItem('nepq-bgm', on ? 'on' : 'off'); } catch (e) { /* ignore */ }
    if (!on) bgmStop(0.2);
  }

  /* ---- この PC だけの差し替え ---- */
  async function loadCustom(name, dataURL) {
    delete custom[name];
    if (!dataURL) return;
    try { custom[name] = await ac().decodeAudioData(await (await fetch(dataURL)).arrayBuffer()); }
    catch (e) { console.warn('custom sound failed', name, e); }
  }
  async function loadAll() {
    const s = await Store.getSounds();
    await Promise.all(Object.keys(s).filter((k) => LABELS[k]).map((k) => loadCustom(k, s[k])));
  }

  function setMuted(m) {
    muted = !!m;
    if (muted) { bgmStop(0); [...active].forEach((h) => stopHandle(h, 0)); }
  }

  window.Sound = {
    setMuted, isMuted: () => muted,
    play, stopSound, preload, loadCustom, loadAll, unlock: ac,
    bgmStart, bgmStop, bgmPlaying, bgmEnabled, bgmSetEnabled, bgmVolume, bgmSetVolume,
    names: Object.keys(LABELS), labels: LABELS, files: FILES, log,
    isCustom: (name) => !!custom[name],
  };
})();
