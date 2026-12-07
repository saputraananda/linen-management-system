import { ikmPool } from '../db/pool.js';

// Log aktivitas: setiap permintaan yang mengubah data (POST/PUT/PATCH/DELETE) dicatat ke tr_activity_log —
// siapa, dari mana, alamat API, isi yang dikirim (tanpa password/token; gambar & tanda tangan diringkas),
// dan hasilnya (kode status). Dicatat setelah respons terkirim supaya tidak memperlambat pengguna.

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const SKIP = ['/api/internal'];
const SENSITIVE = /pass|pwd|token|secret|^pin$|otp|authorization|cookie/i;
const MAX_STR = 300;
const MAX_JSON = 20000;

const ready = ikmPool.query(`
  CREATE TABLE IF NOT EXISTS tr_activity_log (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    user_id VARCHAR(64) NULL,
    user_name VARCHAR(150) NULL,
    user_role VARCHAR(50) NULL,
    hospital_id VARCHAR(64) NULL,
    method VARCHAR(10) NOT NULL,
    path VARCHAR(255) NOT NULL,
    query_json TEXT NULL,
    body_json MEDIUMTEXT NULL,
    files_json TEXT NULL,
    status_code SMALLINT NULL,
    duration_ms INT NULL,
    ip VARCHAR(64) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_activity_created (created_at),
    KEY idx_activity_user (user_name),
    KEY idx_activity_path (path(100))
  )`).catch((err) => {
  console.error('[activityLog] gagal menyiapkan tabel:', err.message);
  return null;
});

const clean = (value, depth = 0) => {
  if (value == null) return value;
  if (typeof value === 'string') {
    if (value.length <= MAX_STR) return value;
    return value.startsWith('data:') ? `[berkas ${value.length} karakter]` : `${value.slice(0, MAX_STR)}…[${value.length} karakter]`;
  }
  if (typeof value !== 'object') return value;
  if (depth > 6) return '[…]';
  if (Array.isArray(value)) return value.slice(0, 500).map((v) => clean(v, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE.test(k) ? '***' : clean(v, depth + 1);
  return out;
};

const toJson = (value) => {
  if (value == null) return null;
  let s;
  try { s = JSON.stringify(clean(value)); } catch { return null; }
  if (!s || s === '{}' || s === '[]') return null;
  return s.length > MAX_JSON ? JSON.stringify({ terpotong: true, isi: s.slice(0, MAX_JSON) }) : s;
};

const fileInfo = (req) => {
  const files = [];
  if (req.file) files.push(req.file);
  if (Array.isArray(req.files)) files.push(...req.files);
  else if (req.files && typeof req.files === 'object') Object.values(req.files).forEach((list) => files.push(...[].concat(list)));
  return files.length ? JSON.stringify(files.map((f) => ({ field: f.fieldname, name: f.originalname, size: f.size }))) : null;
};

export const activityLogger = (req, res, next) => {
  if (!MUTATING.has(req.method) || SKIP.some((p) => req.originalUrl.startsWith(p))) return next();
  const started = Date.now();
  res.on('finish', () => {
    const u = req.user || {};
    // Login: belum ada token, pakai username yang diketik (password tidak pernah dicatat)
    const name = u.nurseName || u.fullName || u.username || req.body?.username || null;
    const [path, qs] = req.originalUrl.split('?');
    const row = [
      u.userUnitId ?? u.id ?? null,
      name ? String(name).slice(0, 150) : null,
      u.role || null,
      u.hospitalId != null ? String(u.hospitalId) : null,
      req.method,
      path.slice(0, 255),
      qs ? toJson(req.query) : null,
      toJson(req.body),
      fileInfo(req),
      res.statusCode,
      Date.now() - started,
      String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim().slice(0, 64) || null,
      String(req.headers['user-agent'] || '').slice(0, 255) || null,
    ];
    ready
      .then((ok) => ok && ikmPool.query(
        `INSERT INTO tr_activity_log
           (user_id, user_name, user_role, hospital_id, method, path, query_json, body_json, files_json,
            status_code, duration_ms, ip, user_agent)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, row))
      .catch((err) => console.error('[activityLog] gagal mencatat:', err.message));
  });
  next();
};
