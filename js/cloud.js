/* クラウド保存（Cloudflare D1）と自動同期
   - だれでも：クラウドの問題を読み込む（発表者ツール・作問の閲覧）
   - 編集キーを登録した PC：作問を編集するたびに自動でクラウドへ保存（編集の 0.5 秒後。続けて編集していても 2 秒ごと。
     タブを閉じる・別のページへ移るときも、未送信の変更をすぐ送る）。画像は別にアップロードして URL で参照
   - 通信できない間はこの PC（IndexedDB）に保存し、つながったら自動で送信
   - 2つの画面で同時に編集したときは、問題ごとにまとめる（前回の同期内容をもとにした 3-way マージ）
   - API がない環境（ローカルの静的サーバー等）では、従来どおりこの PC だけに保存 */
(function () {
  const KEY_LS = 'nepq-edit-key';
  const J = (v) => JSON.stringify(v);
  const S = { mode: 'unknown', key: '', rev: 0, status: 'idle', detail: '', pending: false, synced: false, updatedAt: 0, savedAt: 0 };
  try { S.key = localStorage.getItem(KEY_LS) || ''; } catch (e) { /* ignore */ }
  const subs = new Set(), mergeSubs = new Set();
  function emit(status, detail) {
    S.status = status; S.detail = detail || '';
    subs.forEach((f) => { try { f(S); } catch (e) { console.warn(e); } });
  }

  /* 編集用リンク（…#key=XXXX）で開いたら、キーをこの PC に保存して URL から消す */
  (function grabKeyFromURL() {
    const parts = location.hash.replace(/^#/, '').split('&').filter(Boolean);
    const kp = parts.find((p) => p.startsWith('key='));
    if (!kp) return;
    const k = decodeURIComponent(kp.slice(4)).trim();
    if (k) { S.key = k; try { localStorage.setItem(KEY_LS, k); } catch (e) { /* ignore */ } }
    const rest = parts.filter((p) => p !== kp).join('&');
    history.replaceState(history.state, '', location.pathname + location.search + (rest ? '#' + rest : ''));
  })();

  const KEEPALIVE_MAX = 60000;   // タブを閉じても届く送信（keepalive）の上限（ブラウザの制限は 64KB。UTF-8 のバイト数で数える）
  const bytes = (s) => new TextEncoder().encode(s).length;
  async function api(method, path, body, timeout = 20000, opt = {}) {
    const headers = {};
    if (S.key) headers['x-edit-key'] = S.key;
    let payload = body;
    if (body instanceof Blob) headers['content-type'] = body.type || 'application/octet-stream';
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = J(body); }
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    const init = { method, headers, body: payload, signal: ctl.signal, cache: 'no-store' };
    if (opt.keepalive && typeof payload === 'string' && bytes(payload) < KEEPALIVE_MAX) init.keepalive = true;
    try { return await fetch('/api/' + path, init); }
    finally { clearTimeout(t); }
  }
  async function readJSON(r) {
    try { return (r.headers.get('content-type') || '').includes('application/json') ? await r.json() : null; } catch (e) { return null; }
  }

  async function pull() {
    let r;
    try { r = await api('GET', 'questions', undefined, 15000); }
    catch (e) { S.mode = location.protocol === 'file:' ? 'local' : 'offline'; return null; }
    const d = await readJSON(r);
    if (!d || typeof d.ok !== 'boolean') { S.mode = 'local'; return null; }   // API のない環境
    if (!r.ok || !d.ok) { S.mode = 'offline'; return null; }
    S.mode = 'cloud'; S.updatedAt = d.updatedAt || 0;
    return { rev: d.rev || 0, questions: Array.isArray(d.questions) ? d.questions : null };
  }

  const baseOf = (rev, list) => ({ rev, order: list.map((q) => q.id), items: Object.fromEntries(list.map((q) => [q.id, J(q)])) });

  /* 3-way マージ：base = 前回クラウドと一致していた内容、local = この画面、remote = クラウドの最新 */
  function merge(base, local, remote) {
    const B = (base && base.items) || {}, bOrder = (base && base.order) || [];
    const L = new Map(local.map((q) => [q.id, q])), R = new Map(remote.map((q) => [q.id, q]));
    const pick = new Map();
    for (const id of new Set([...R.keys(), ...L.keys(), ...Object.keys(B)])) {
      const b = B[id], l = L.get(id), r = R.get(id);
      const lc = (l ? J(l) : undefined) !== b, rc = (r ? J(r) : undefined) !== b;
      let v;
      if (!lc) v = r;                    // この画面では変更なし → クラウドの内容
      else if (!rc) v = l;               // この画面だけで変更（追加・編集・削除）
      else if (!l) v = r;                // こちらで削除・あちらで編集 → 編集を残す
      else if (!r) v = l;                // こちらで編集・あちらで削除 → 編集を残す
      else v = (l.updatedAt || 0) >= (r.updatedAt || 0) ? l : r;   // 両方で編集 → 新しい方
      if (v) pick.set(id, v);
    }
    const lOrder = local.map((q) => q.id).filter((id) => pick.has(id));
    const rOrder = remote.map((q) => q.id).filter((id) => pick.has(id));
    const moved = J(local.map((q) => q.id).filter((id) => id in B)) !== J(bOrder.filter((id) => L.has(id)));
    let order;
    if (moved) order = [...lOrder, ...rOrder.filter((id) => !lOrder.includes(id))];
    else {
      order = [...rOrder];
      lOrder.forEach((id, i) => {
        if (order.includes(id)) return;
        const prev = lOrder.slice(0, i).reverse().find((x) => order.includes(x));
        order.splice(prev ? order.indexOf(prev) + 1 : 0, 0, id);
      });
    }
    return order.map((id) => pick.get(id));
  }

  /* 画像は中身のハッシュで比べる（クラウドの URL 名 = 画像の SHA-256） */
  const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
  async function imageKey(src) {
    const m = /\/api\/images\/([0-9a-f]{64})$/.exec(src || '');
    if (m) return m[1];
    if (typeof src === 'string' && src.startsWith('data:') && crypto.subtle) {
      try { return hex(await crypto.subtle.digest('SHA-256', await (await fetch(src)).arrayBuffer())); } catch (e) { /* ignore */ }
    }
    return src || null;
  }
  async function signature(q) {
    const answers = await Promise.all((q.answers || []).map(async (a) => [a.text || '', a.image ? await imageKey(a.image) : null,
      a.masks || [], a.tpos || '', a.tsize || '', a.tcolor || '', a.fit || '']));
    return J([(q.genre || '').trim(), q.text || '', q.timeLimit || 60, answers]);
  }
  const isSample = (q) => (q.genre || '') === '社会' && q.text === '面積が大きい都道府県 ベスト10' && (q.answers || []).every((a) => !a.image);

  /* このブラウザで初めてクラウドに接続したとき：以前この PC に保存していた問題を退避し、クラウドにない問題を記録 */
  async function rememberLocalOnly(local, remote) {
    if (!(await Store.get('preCloudBackup'))) await Store.set('preCloudBackup', { savedAt: Date.now(), questions: local });
    const sigs = new Set(await Promise.all(remote.map(signature)));
    const only = [];
    for (const q of local) if (!isSample(q) && !sigs.has(await signature(q))) only.push(q);
    if (only.length) await Store.set('pendingMigration', only);
  }

  /* 読み込み：クラウドの最新と、この PC の未送信の変更をまとめた一覧を返す */
  async function load(opts = {}) {
    const local = await Store.get('questions');
    const remote = await pull();
    const base = await Store.get('syncBase');
    if (!remote) {
      S.rev = base ? base.rev : 0; S.synced = !!base;
      if (S.mode === 'local') {
        emit('local');
        if (!local) { const s = [Store.sample()]; await Store.set('questions', s); return s; }
        return local;
      }
      emit('offline');
      return local || [];
    }
    const rq = remote.questions || [];
    if (!base) {
      if (local && local.length) await rememberLocalOnly(local, rq);
      await Store.set('questions', rq);
      await Store.set('syncBase', baseOf(remote.rev, rq));
      S.rev = remote.rev; S.synced = true; S.pending = false;
      emit('synced');
      return rq;
    }
    const merged = merge(base, local || [], rq);
    await Store.set('questions', merged);
    await Store.set('syncBase', baseOf(remote.rev, rq));
    S.rev = remote.rev; S.synced = true;
    if (J(merged) !== J(rq)) {
      S.pending = true;
      if (opts.autoPush) schedulePush(() => merged, 300); else emit(S.key ? 'pending' : 'nokey');
    } else { S.pending = false; emit('synced'); }
    return merged;
  }

  /* ---- クラウドへの保存 ---- */
  let timer = null, busy = false, again = false, source = null, retry = 0, firstAt = 0;
  const SAVE_DELAY = 500, SAVE_MAX_WAIT = 2000;
  const hasDataImages = (list) => list.some((q) => (q.answers || []).some((a) => typeof a.image === 'string' && a.image.startsWith('data:')));
  function tidy(list) {   // 使われなくなった古い項目（お題の画像）を消す
    list.forEach((q) => { if ('image' in q && (q.image == null || String(q.image).startsWith('data:'))) delete q.image; });
  }
  async function uploadImages(list) {
    for (const q of list) {
      for (const a of q.answers || []) {
        const src = a.image;
        if (typeof src !== 'string' || !src.startsWith('data:')) continue;
        let blob = await (await fetch(src)).blob();
        let r = await api('POST', 'images', blob, 90000);
        if (r.status === 413 || r.status === 415) { blob = await Store.shrinkImage(blob); r = await api('POST', 'images', blob, 90000); }
        if (r.status === 401) throw Object.assign(new Error('編集キーが違います'), { badkey: true });
        const d = await readJSON(r);
        if (!r.ok || !d || !d.url) throw new Error((d && d.error) || ('画像の保存に失敗（HTTP ' + r.status + '）'));
        if (a.image === src) a.image = d.url;
      }
    }
  }
  /* 編集のたびに呼ぶ：0.5 秒後に保存（続けて編集している間も、最初の変更から 2 秒以内には保存） */
  function schedulePush(getList, delay = SAVE_DELAY) {
    if (getList) source = getList;
    S.pending = true;
    if (S.mode === 'local') return;
    if (!S.key) { emit('nokey'); return; }
    if (!S.synced) { emit('offline'); return; }
    if (!firstAt) firstAt = Date.now();
    emit('waiting');
    const wait = Math.max(0, Math.min(delay, firstAt + SAVE_MAX_WAIT - Date.now()));
    clearTimeout(timer); timer = setTimeout(push, wait);
  }
  async function push() {
    clearTimeout(timer);
    if (!source || !S.key || !S.synced || S.mode === 'local') return;
    if (busy) { again = true; return; }
    busy = true; firstAt = 0; emit('saving');
    try {
      const list = source();
      for (let tries = 0; ; tries++) {
        tidy(list);
        if (hasDataImages(list)) await uploadImages(list);   // 画像がなければ、ここで待たずにすぐ送信を始める（タブを閉じるときも間に合う）
        const sent = JSON.parse(J(list));
        const r = await api('PUT', 'questions', { questions: sent, baseRev: S.rev }, 30000, { keepalive: true });
        if (r.status === 401) { await r.text(); S.pending = true; emit('badkey'); return; }
        if (r.status === 409 && tries < 5) {          // 他の画面が先に保存していた → まとめてから保存し直す
          const d = await r.json();
          const merged = merge(await Store.get('syncBase'), list, d.questions || []);
          list.splice(0, list.length, ...merged);
          S.rev = d.rev;
          await Store.set('syncBase', baseOf(d.rev, d.questions || []));
          mergeSubs.forEach((f) => { try { f(list); } catch (e) { console.warn(e); } });
          continue;
        }
        const d = await readJSON(r);
        if (!r.ok || !d || !d.ok) throw new Error((d && d.error) || ('HTTP ' + r.status));
        S.rev = d.rev; S.updatedAt = d.updatedAt; S.savedAt = Date.now(); S.mode = 'cloud'; retry = 0;
        await Store.set('syncBase', baseOf(d.rev, sent));
        await Store.set('questions', list);
        S.pending = again || J(list) !== J(sent);
        if (S.pending && !again) timer = setTimeout(push, 500);   // 送信中に変更があった
        emit(S.pending ? 'waiting' : 'saved');
        return;
      }
    } catch (e) {
      S.pending = true;
      if (e && e.badkey) { emit('badkey'); return; }
      S.mode = 'offline';
      emit('offline', String((e && e.message) || e));
      retry = Math.min(60000, retry ? retry * 2 : 3000);
      timer = setTimeout(push, retry);
    } finally {
      busy = false;
      if (again) { again = false; clearTimeout(timer); timer = setTimeout(push, 300); }
    }
  }
  /* 未送信の変更を今すぐ送って、終わるまで待つ */
  function flush(timeoutMs = 120000) {
    if (source && S.pending && S.key && S.synced && S.mode !== 'local') push();
    const t0 = Date.now();
    return new Promise((resolve) => {
      (function check() {
        const done = !busy && (!S.pending || ['offline', 'badkey', 'nokey'].includes(S.status) || S.mode === 'local');
        if (done || Date.now() - t0 > timeoutMs) resolve(S); else setTimeout(check, 150);
      })();
    });
  }
  /* タブを閉じる・別のページへ移る・ほかのアプリに切り替えるとき：未送信の変更を今すぐ送る。
     送り終えられる（＝閉じても大丈夫）なら true。画像のアップロードが残っているときなどは false */
  function flushNow() {
    if (!S.pending || !source) return true;
    if (!S.key || !S.synced || S.mode === 'local') return true;   // ここでは送れない（この PC には保存済み。次に開いたとき送る）
    const list = source();
    const closeSafe = !hasDataImages(list) && bytes(J({ questions: list, baseRev: S.rev })) < KEEPALIVE_MAX;
    const wasBusy = busy;   // 送信中なら、終わってからもう一度送る必要がある（閉じると間に合わない）
    if (!wasBusy) push(); else again = true;
    return closeSafe && !wasBusy;
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushNow(); });
  window.addEventListener('pagehide', () => { flushNow(); });

  /* 一覧をまるごと保存（読み込み・移行用）。この PC に保存してからクラウドへ */
  async function saveAll(list) {
    await Store.set('questions', list);
    schedulePush(() => list, 0);
    return flush();
  }

  /* ---- 編集キー ---- */
  async function checkKey(k) {
    const prev = S.key; S.key = (k || '').trim();
    try { const r = await api('GET', 'auth', undefined, 12000); await r.text(); return r.ok; }
    catch (e) { return null; }    // 通信できない
    finally { S.key = prev; }
  }
  async function setKey(k) {
    const ok = await checkKey(k);
    if (ok) { S.key = k.trim(); try { localStorage.setItem(KEY_LS, S.key); } catch (e) { /* ignore */ } emit('keyok'); }
    return ok;
  }
  function clearKey() { S.key = ''; try { localStorage.removeItem(KEY_LS); } catch (e) { /* ignore */ } emit('nokey'); }

  /* 書き出し用：クラウドの画像を埋め込んだコピー（別のアプリ・PC でも読める） */
  function blobToDataURL(b) {
    return new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(fr.error); fr.readAsDataURL(b); });
  }
  async function portable(list) {
    const copy = JSON.parse(J(list));
    for (const q of copy) {
      for (const a of q.answers || []) {
        if (a.image && !String(a.image).startsWith('data:')) {
          try { a.image = await blobToDataURL(await (await fetch(a.image)).blob()); } catch (e) { /* 取得できない画像はそのまま */ }
        }
      }
    }
    return copy;
  }

  window.addEventListener('online', () => { if (S.pending && source && S.key && S.synced) push(); });
  window.Cloud = {
    state: () => S, load, schedulePush, push, flush, flushNow, saveAll, setKey, clearKey, checkKey, portable, merge,
    onStatus: (f) => { subs.add(f); f(S); }, onMerge: (f) => mergeSubs.add(f),
    takePendingMigration: async () => (await Store.get('pendingMigration')) || [],
    clearPendingMigration: () => Store.set('pendingMigration', null),
  };
})();
