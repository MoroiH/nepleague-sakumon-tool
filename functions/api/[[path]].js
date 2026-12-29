/* クラウド保存 API（Cloudflare Pages Functions + D1）
   GET  /api/questions          問題一覧（だれでも閲覧可。発表者ツール・公開用）
   PUT  /api/questions          問題一覧を保存（編集キーが必要。rev で同時編集を検出 → 409）
   POST /api/images             画像をアップロード（編集キーが必要）→ { url: "/api/images/<sha256>" }
   GET  /api/images/<sha256>    画像（中身のハッシュが名前なので永久キャッシュ可）
   GET  /api/auth               編集キーの確認
   バインディング: DB（D1）、EDIT_KEY（シークレット） */
const MAX_DOC = 1_900_000;            // 問題データ（画像は別保存）の上限。D1 の 1 値 2MB 制限内
const MAX_IMG = 1_400_000;            // 画像1枚の上限（base64 にして 2MB 未満）
const IMG_TYPES = ['image/webp', 'image/png', 'image/jpeg', 'image/gif'];
const HISTORY_EVERY = 10 * 60 * 1000; // 履歴（復元用）は10分に1回まで
const HISTORY_KEEP = 100;
const HASH_RE = /^[0-9a-f]{64}$/;
const IMG_URL_RE = /^\/api\/images\/[0-9a-f]{64}$/;

let ready = false;
async function ensureSchema(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS doc (id TEXT PRIMARY KEY, rev INTEGER NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS images (hash TEXT PRIMARY KEY, mime TEXT NOT NULL, b64 TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS history (id INTEGER PRIMARY KEY AUTOINCREMENT, rev INTEGER NOT NULL, data TEXT NOT NULL, saved_at INTEGER NOT NULL)'),
  ]);
  ready = true;
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

function authorized(request, env) {
  const want = env.EDIT_KEY || '', got = request.headers.get('x-edit-key') || '';
  if (!want || got.length !== want.length) return false;
  let d = 0;
  for (let i = 0; i < want.length; i++) d |= got.charCodeAt(i) ^ want.charCodeAt(i);
  return d === 0;
}

function validate(questions) {
  if (!Array.isArray(questions) || questions.length > 1000) return 'questions must be an array';
  const ids = new Set();
  for (const q of questions) {
    if (!q || typeof q !== 'object' || typeof q.id !== 'string' || !q.id || q.id.length > 64 || ids.has(q.id)) return 'bad question id';
    ids.add(q.id);
    if (!Array.isArray(q.answers) || q.answers.length > 10) return 'bad answers';
    for (const a of q.answers) {
      if (!a || typeof a !== 'object') return 'bad answer';
      if (a.image != null && !(typeof a.image === 'string' && IMG_URL_RE.test(a.image))) return 'images must be uploaded first';
    }
  }
  return null;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
function toB64(buf) {
  const u8 = new Uint8Array(buf);
  if (u8.toBase64) return u8.toBase64();
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(b64);
  const s = atob(b64), u8 = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i);
  return u8;
}

async function readDoc(db) {
  const row = await db.prepare('SELECT rev, data, updated_at FROM doc WHERE id = ?').bind('questions').first();
  return { rev: row ? row.rev : 0, updatedAt: row ? row.updated_at : 0, questions: row ? JSON.parse(row.data) : null };
}

export async function onRequest({ request, env, params }) {
  if (!env.DB) return json({ ok: false, error: 'DB binding missing' }, 500);
  const db = env.DB, method = request.method;
  const seg = [].concat(params.path || []);
  try {
    await ensureSchema(db);

    if (seg[0] === 'questions' && seg.length === 1) {
      if (method === 'GET') return json({ ok: true, ...(await readDoc(db)) });
      if (method === 'PUT') {
        if (!authorized(request, env)) return json({ ok: false, error: 'unauthorized' }, 401);
        const text = await request.text();
        if (text.length > MAX_DOC + 10_000) return json({ ok: false, error: 'too large' }, 413);
        let body;
        try { body = JSON.parse(text); } catch { return json({ ok: false, error: 'bad json' }, 400); }
        const err = validate(body && body.questions);
        if (err) return json({ ok: false, error: err }, 400);
        const data = JSON.stringify(body.questions);
        if (data.length > MAX_DOC) return json({ ok: false, error: 'too large' }, 413);
        const baseRev = Math.max(0, Math.floor(Number(body.baseRev) || 0)), now = Date.now();
        const res = baseRev === 0
          ? await db.prepare('INSERT INTO doc (id, rev, data, updated_at) VALUES (?, 1, ?, ?) ON CONFLICT(id) DO NOTHING').bind('questions', data, now).run()
          : await db.prepare('UPDATE doc SET rev = rev + 1, data = ?, updated_at = ? WHERE id = ? AND rev = ?').bind(data, now, 'questions', baseRev).run();
        if (!res.meta.changes) return json({ ok: false, error: 'conflict', ...(await readDoc(db)) }, 409);   // 他の画面が先に保存した
        const rev = baseRev + 1;
        const last = await db.prepare('SELECT saved_at FROM history ORDER BY id DESC LIMIT 1').first();
        if (!last || now - last.saved_at > HISTORY_EVERY) {
          await db.batch([
            db.prepare('INSERT INTO history (rev, data, saved_at) VALUES (?, ?, ?)').bind(rev, data, now),
            db.prepare('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY id DESC LIMIT ?)').bind(HISTORY_KEEP),
          ]);
        }
        return json({ ok: true, rev, updatedAt: now });
      }
    }

    if (seg[0] === 'images') {
      if (method === 'POST' && seg.length === 1) {
        if (!authorized(request, env)) return json({ ok: false, error: 'unauthorized' }, 401);
        const type = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (!IMG_TYPES.includes(type)) return json({ ok: false, error: 'unsupported image type' }, 415);
        const buf = await request.arrayBuffer();
        if (!buf.byteLength) return json({ ok: false, error: 'empty' }, 400);
        if (buf.byteLength > MAX_IMG) return json({ ok: false, error: 'too large' }, 413);
        const hash = hex(await crypto.subtle.digest('SHA-256', buf));
        await db.prepare('INSERT INTO images (hash, mime, b64, size, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(hash) DO NOTHING')
          .bind(hash, type, toB64(buf), buf.byteLength, Date.now()).run();
        return json({ ok: true, url: '/api/images/' + hash });
      }
      if ((method === 'GET' || method === 'HEAD') && seg.length === 2 && HASH_RE.test(seg[1])) {
        const etag = `"${seg[1]}"`;
        const cache = { 'cache-control': 'public, max-age=31536000, immutable', etag };
        if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: cache });
        const row = await db.prepare('SELECT mime, b64 FROM images WHERE hash = ?').bind(seg[1]).first();
        if (!row) return json({ ok: false, error: 'not found' }, 404);
        return new Response(method === 'HEAD' ? null : fromB64(row.b64), {
          headers: { ...cache, 'content-type': row.mime, 'x-content-type-options': 'nosniff' },
        });
      }
    }

    if (seg[0] === 'auth' && seg.length === 1 && method === 'GET') {
      return authorized(request, env) ? json({ ok: true }) : json({ ok: false, error: 'unauthorized' }, 401);
    }
    return json({ ok: false, error: 'not found' }, 404);
  } catch (e) {
    return json({ ok: false, error: String((e && e.message) || e) }, 500);
  }
}
