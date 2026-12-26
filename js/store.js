/* データ保存（IndexedDB）: 問題・効果音をブラウザ内に保存 */
(function () {
  const DB_NAME = 'nepq-sakumon-tool', STORE = 'kv';
  let dbp = null;
  function openDB() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function get(k) {
    const db = await openDB();
    return new Promise((res, rej) => {
      const q = db.transaction(STORE).objectStore(STORE).get(k);
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
  }
  async function set(k, v) {
    const db = await openDB();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(v, k);
      tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error);
    });
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function newQuestion() {
    return { id: uid(), genre: '', text: '', image: null, timeLimit: 60,
      answers: Array.from({ length: 10 }, () => ({ text: '', image: null, masks: [] })) };
  }
  function sample() {
    const q = newQuestion();
    q.genre = '社会';
    q.text = '面積が大きい都道府県 ベスト10';
    ['北海道', '岩手県', '福島県', '長野県', '新潟県', '秋田県', '岐阜県', '青森県', '山形県', '鹿児島県']
      .forEach((t, i) => (q.answers[i].text = t));
    return q;
  }
  async function getQuestions() {
    let qs = await get('questions');
    if (!qs) { qs = [sample()]; await set('questions', qs); }
    return qs;
  }
  /* 画像を縮小して dataURL に */
  function fileToDataURL(file, max = 1000) {
    return new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onerror = () => rej(fr.error);
      fr.onload = () => {
        const img = new Image();
        img.onerror = () => rej(new Error('画像を読み込めません'));
        img.onload = () => {
          const s = Math.min(1, max / Math.max(img.width, img.height));
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          res(c.toDataURL('image/webp', 0.88));
        };
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }
  window.Store = {
    get, set, uid, newQuestion, getQuestions, fileToDataURL,
    saveQuestions: (qs) => set('questions', qs),
    getSounds: async () => (await get('sounds')) || {},
    saveSounds: (s) => set('sounds', s),
  };
})();
