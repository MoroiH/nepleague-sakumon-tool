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
  window.Board = { createBoard, fitText, W, H };
})();
