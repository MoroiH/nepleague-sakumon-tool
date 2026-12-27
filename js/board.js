/* ボード（空のボード画像 img/board.png 1920x1080）上の座標。元画像のピクセル位置から算出 */
(function () {
  const W = 1920, H = 1080;
  const COLS = [0, 382.5, 768.5, 1154.5, 1540, 1920];
  const ROWS = [51.5, 470, 889.5];
  const BAR = { x1: 110, x2: 1810, y1: 924, y2: 992 };
  const pct = (v, t) => (v / t) * 100 + '%';
  function cellRect(i) {
    const c = i % 5, r = Math.floor(i / 5);
    return { left: pct(COLS[c], W), top: pct(ROWS[r], H),
      width: pct(COLS[c + 1] - COLS[c], W), height: pct(ROWS[r + 1] - ROWS[r], H) };
  }
  function place(el, rect) { Object.assign(el.style, rect); return el; }
  function createBoard(extraClass) {
    const el = document.createElement('div');
    el.className = 'board ' + (extraClass || '');
    const cells = [];
    for (let i = 0; i < 10; i++) {
      const c = place(document.createElement('div'), cellRect(i));
      c.className = 'cell'; c.dataset.i = i;
      el.appendChild(c); cells.push(c);
    }
    const bar = place(document.createElement('div'), {
      left: pct(BAR.x1, W), top: pct(BAR.y1, H),
      width: pct(BAR.x2 - BAR.x1, W), height: pct(BAR.y2 - BAR.y1, H) });
    bar.className = 'bar';
    el.appendChild(bar);
    return { el, cells, bar };
  }
  /* 要素に収まる最大フォントサイズに調整 */
  function fitText(el, maxPx, minPx = 8, box) {
    const bw = box ? box.w : el.clientWidth, bh = box ? box.h : el.clientHeight;
    let lo = minPx, hi = maxPx, best = minPx;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      el.style.fontSize = mid + 'px';
      if (el.scrollHeight <= bh + 2 && el.scrollWidth <= bw + 1) { best = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    el.style.fontSize = best + 'px';
  }

  /* ---- 答えマスの描画（作問・発表者ツール共通） ----
     a = { text, image, fit:'contain'|'cover', masks:[{x,y,w,h}] (マス内の 0〜1 の割合), tpos:'top'|'middle'|'bottom', tsize:'L'|'M'|'S', tcolor:'auto'|'pink'|'black'|'white' } */
  const hasContent = (a) => !!(a && (((a.text || '').trim()) || a.image));
  function renderCell(cell, a, i) {
    a = a || {};
    const old = cell.querySelector('.cv'); if (old) old.remove();
    const cv = document.createElement('div'); cv.className = 'cv';
    if (!hasContent(a)) cv.classList.add('empty');
    if (a.image) {
      // fit: 'contain' = 画像全体を表示（余白は同じ画像をぼかして埋める） / それ以外（未設定の既存データ含む）= マスいっぱいに拡大
      const contain = a.fit === 'contain';
      cv.classList.add('has-img', contain ? 'fit-contain' : 'fit-cover');
      if (contain) { const bg = document.createElement('img'); bg.className = 'cimg-bg'; bg.src = a.image; bg.alt = ''; bg.draggable = false; cv.appendChild(bg); }
      const im = document.createElement('img'); im.className = 'cimg'; im.src = a.image; im.alt = ''; im.draggable = false; cv.appendChild(im);
      const bd = document.createElement('div'); bd.className = 'badge' + (i === 9 ? ' two' : ''); bd.textContent = i + 1; cv.appendChild(bd);
    }
    const text = (a.text || '').replace(/\s+$/, '');
    if (text.trim()) {
      const color = a.tcolor && a.tcolor !== 'auto' ? a.tcolor : (a.image ? 'pink' : 'black');
      const box = document.createElement('div');
      box.className = `ctext pos-${a.tpos || (a.image ? 'bottom' : 'middle')} col-${color}`;
      box.dataset.size = a.tsize || 'M';
      const tx = document.createElement('span'); tx.className = 'tx'; tx.textContent = text; tx.dataset.text = text;
      box.appendChild(tx); cv.appendChild(box);
    }
    (a.masks || []).forEach((m, k) => cv.appendChild(makeMask(m, k)));
    if (!(a.masks || []).length) cv.classList.add('nomask');
    cell.appendChild(cv);
    return cv;
  }
  function makeMask(m, k) {
    const d = document.createElement('div'); d.className = 'mask'; d.dataset.k = k;
    d.innerHTML = '<span>?</span>';
    placeMask(d, m); return d;
  }
  function placeMask(d, m) {
    Object.assign(d.style, { left: m.x * 100 + '%', top: m.y * 100 + '%', width: m.w * 100 + '%', height: m.h * 100 + '%' });
  }
  /* マス内の文字を枠に収まる最大サイズに */
  function fitCell(cell, boardW) {
    const box = cell.querySelector('.ctext'); if (!box) return;
    const tx = box.querySelector('.tx');
    const img = !!cell.querySelector('.cv.has-img');
    // まず「大」の上限でマスに収まる最大サイズを求め、そこから 大100%・中80%・小62% に縮める
    //（長い文字でも大・中・小の差が必ず出るように）
    const max = Math.max(10, Math.round(boardW * (img ? 0.04 : 0.058)));
    const scale = { L: 1, M: 0.8, S: 0.62 }[box.dataset.size] || 0.8;
    const bx = { w: box.clientWidth, h: box.clientHeight };
    // 改行は入力どおり。1行の文字は、小さくなりすぎる時だけ自動で折り返す
    tx.style.whiteSpace = 'pre'; fitText(tx, max, 8, bx);
    let size = parseFloat(tx.style.fontSize);
    if (!tx.dataset.text.includes('\n') && size < max * 0.55) {
      tx.style.whiteSpace = 'pre-wrap'; fitText(tx, max, 8, bx);
      const wrapped = parseFloat(tx.style.fontSize);
      if (wrapped < size * 1.3) tx.style.whiteSpace = 'pre'; else size = wrapped;
    }
    tx.style.fontSize = Math.max(8, Math.floor(size * scale)) + 'px';
  }
  window.Board = { createBoard, fitText, renderCell, makeMask, placeMask, fitCell, hasContent, W, H };
})();
