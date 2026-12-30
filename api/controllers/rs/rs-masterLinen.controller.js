import { ikmPool } from '../../db/pool.js';
import { parsePaging, buildPagination, offsetOf } from '../../utils/paging.js';
import { linenRequestSchemaReady } from '../../utils/linenRequestSchema.js';

// RS hanya boleh melihat linennya sendiri: hospital_id SELALU dari token (req.user.id), tidak pernah dari request.

const NAME_SQL = `COALESCE(NULLIF(TRIM(hl.hospital_linen_name), ''),
  CONCAT_WS(' ', l.linen_name, sz.size_name, cl.color_name, mt.material_name))`;
const MASTER_JOIN = `
  LEFT JOIN mst_linen l ON l.id = hl.linen_id
  LEFT JOIN mst_size sz ON sz.id = l.size_id
  LEFT JOIN mst_color cl ON cl.id = l.color_id
  LEFT JOIN mst_material mt ON mt.id = l.material_id`;

const TAB_SQL = {
  SEWA: "hl.ownership_type = 'SEWA' AND hl.is_commercial = 0",
  MILIK_RS: "hl.ownership_type = 'MILIK_RS' AND hl.is_commercial = 0",
  KOMERSIL: 'hl.is_commercial = 1',
};
const STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];
const DEFAULT_UNIT_ID = 2; // PCS
const MAX_QTY = 100000;

const likeOf = (v) => `%${String(v || '').trim().slice(0, 100).toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const fail = (res, e, label) => {
  if (e.status) return res.status(e.status).json({ success: false, message: e.message });
  console.error(label, e);
  return res.status(500).json({ success: false, message: 'Terjadi kesalahan pada server' });
};
const notifyChanged = (req, hospitalId) => {
  req.app.get('io')?.to(`hospital_${hospitalId}`).emit('data_changed', {
    type: 'LINEN_REQUEST', message: 'Request linen diperbarui', hospitalId: Number(hospitalId),
  });
};

// GET /master-linen?tab=SEWA|MILIK_RS|KOMERSIL&search=&page=&limit=
export const listMasterLinen = async (req, res) => {
  try {
    await linenRequestSchemaReady;
    const hid = Number(req.user.id);
    const tab = TAB_SQL[req.query.tab] ? req.query.tab : 'SEWA';
    const paging = parsePaging(req.query);
    const where = [`hl.hospital_id = ?`, TAB_SQL[tab]];
    const params = [hid];
    if (String(req.query.search || '').trim()) {
      where.push(`LOWER(CONCAT_WS(' ', ${NAME_SQL}, l.linen_name)) LIKE ?`);
      params.push(likeOf(req.query.search));
    }
    const from = `FROM mst_hospital_linen hl ${MASTER_JOIN} WHERE ${where.join(' AND ')}`;
    const [[{ total }]] = await ikmPool.query(`SELECT COUNT(*) AS total ${from}`, params);
    const pagination = buildPagination(paging, total);
    const [rows] = await ikmPool.query(
      `SELECT hl.id, ${NAME_SQL} AS linen_name, hl.ownership_type, hl.unit_id, hl.unit, hl.grammage,
              hl.washing_price_type, hl.washing_price, hl.rental_price, hl.stock_in_rs, hl.is_active, hl.is_commercial,
              (SELECT r.request_type FROM tr_hospital_linen_request r
                WHERE r.hospital_linen_id = hl.id AND r.status = 'PENDING' ORDER BY r.id DESC LIMIT 1) AS pending_type
       ${from} ORDER BY hl.is_active DESC, linen_name ASC, hl.id ASC LIMIT ? OFFSET ?`,
      [...params, pagination.limit, offsetOf(pagination)]);
    const [[counts]] = await ikmPool.query(
      `SELECT COALESCE(SUM(${TAB_SQL.SEWA}), 0) AS SEWA, COALESCE(SUM(${TAB_SQL.MILIK_RS}), 0) AS MILIK_RS,
              COALESCE(SUM(${TAB_SQL.KOMERSIL}), 0) AS KOMERSIL
         FROM mst_hospital_linen hl WHERE hl.hospital_id = ?`, [hid]);
    const [[{ pending }]] = await ikmPool.query(
      "SELECT COUNT(*) AS pending FROM tr_hospital_linen_request WHERE hospital_id = ? AND status = 'PENDING'", [hid]);
    res.json({
      success: true, data: rows, pagination,
      counts: { SEWA: Number(counts.SEWA), MILIK_RS: Number(counts.MILIK_RS), KOMERSIL: Number(counts.KOMERSIL), PENDING: Number(pending) },
    });
  } catch (e) { fail(res, e, 'listMasterLinen'); }
};

// GET /master-linen/:id/rooms — sebaran stok satu linen per ruangan
export const getLinenRooms = async (req, res) => {
  try {
    const hid = Number(req.user.id);
    const [[linen]] = await ikmPool.query(
      'SELECT id, stock_in_rs FROM mst_hospital_linen WHERE id = ? AND hospital_id = ?', [Number(req.params.id) || 0, hid]);
    if (!linen) throw bad('Linen tidak ditemukan', 404);
    const [rooms] = await ikmPool.query(
      `SELECT r.id AS room_id, r.room_name, r.is_gudang_linen, hlr.stock_in_rs AS stock
         FROM mst_hospital_linen_rooms hlr
         INNER JOIN mst_rooms_rs r ON r.id = hlr.room_id AND r.hospital_id = ?
        WHERE hlr.hospital_linen_id = ? AND hlr.stock_in_rs <> 0
        ORDER BY r.room_name`, [hid, linen.id]);
    res.json({ success: true, total: Number(linen.stock_in_rs) || 0, rooms });
  } catch (e) { fail(res, e, 'getLinenRooms'); }
};

// GET /master-linen/options — ruangan RS ini, satuan, dan nama master linen untuk saran ketik
export const getOptions = async (req, res) => {
  try {
    const [rooms] = await ikmPool.query('SELECT id, room_name FROM mst_rooms_rs WHERE hospital_id = ? ORDER BY room_name', [req.user.id]);
    const [units] = await ikmPool.query('SELECT id, code, name FROM mst_unit WHERE is_active = 1 ORDER BY name');
    const [masters] = await ikmPool.query(
      `SELECT l.id, CONCAT_WS(' ', l.linen_name, sz.size_name, cl.color_name, mt.material_name) AS name
         FROM mst_linen l
         LEFT JOIN mst_size sz ON sz.id = l.size_id
         LEFT JOIN mst_color cl ON cl.id = l.color_id
         LEFT JOIN mst_material mt ON mt.id = l.material_id
        ORDER BY name`);
    res.json({ success: true, rooms, units, masters });
  } catch (e) { fail(res, e, 'masterLinen getOptions'); }
};

// GET /master-linen/requests?status=&search=&page=&limit=
export const listRequests = async (req, res) => {
  try {
    await linenRequestSchemaReady;
    const paging = parsePaging(req.query);
    const where = ['r.hospital_id = ?'];
    const params = [Number(req.user.id)];
    if (STATUSES.includes(req.query.status)) { where.push('r.status = ?'); params.push(req.query.status); }
    if (String(req.query.search || '').trim()) { where.push('LOWER(r.linen_name) LIKE ?'); params.push(likeOf(req.query.search)); }
    const from = `FROM tr_hospital_linen_request r LEFT JOIN mst_unit u ON u.id = r.unit_id WHERE ${where.join(' AND ')}`;
    const [[{ total }]] = await ikmPool.query(`SELECT COUNT(*) AS total ${from}`, params);
    const pagination = buildPagination(paging, total);
    const [rows] = await ikmPool.query(
      `SELECT r.*, DATE_FORMAT(r.created_at, '%Y-%m-%d %H:%i:%s') AS created_at,
              DATE_FORMAT(r.processed_at, '%Y-%m-%d %H:%i:%s') AS processed_at, u.name AS unit_name ${from} ORDER BY (r.status = 'PENDING') DESC, r.id DESC LIMIT ? OFFSET ?`,
      [...params, pagination.limit, offsetOf(pagination)]);
    res.json({ success: true, data: rows, pagination });
  } catch (e) { fail(res, e, 'listRequests'); }
};

const MAX_GRAMMAGE = 100000; // gram
// Kosong = tidak diisi (null)
const parseGrammage = (v) => {
  if (v === undefined || v === null || String(v).trim() === '') return null;
  const n = Math.round(Number(v) * 10000) / 10000;
  if (!Number.isFinite(n) || n <= 0 || n > MAX_GRAMMAGE) throw bad('Gramasi harus angka lebih dari 0 (dalam gram)');
  return n;
};

const parseRooms = async (conn, hospitalId, input) => {
  const qtyByRoom = new Map();
  for (const r of Array.isArray(input) ? input : []) {
    const id = Number(r?.room_id);
    const qty = Number(r?.qty);
    if (!id || !qty) continue;
    if (!Number.isInteger(qty) || qty < 0 || qty > MAX_QTY) throw bad('Jumlah stok harus angka bulat yang wajar');
    qtyByRoom.set(id, qty);
  }
  if (!qtyByRoom.size) return [];
  const [valid] = await conn.query('SELECT id, room_name FROM mst_rooms_rs WHERE hospital_id = ? AND id IN (?)', [hospitalId, [...qtyByRoom.keys()]]);
  if (valid.length !== qtyByRoom.size) throw bad('Ada ruangan yang bukan milik rumah sakit ini');
  return valid.map((r) => ({ room_id: r.id, room_name: r.room_name, qty: qtyByRoom.get(r.id) }));
};

// POST /master-linen/requests
export const createRequest = async (req, res) => {
  const hid = Number(req.user.id);
  const b = req.body || {};
  const type = b.request_type;
  const notes = String(b.notes || '').trim().slice(0, 500) || null;
  let conn;
  try {
    await linenRequestSchemaReady;
    if (!['ADD', 'EDIT', 'DEACTIVATE', 'ACTIVATE'].includes(type)) throw bad('Jenis request tidak dikenal');
    const name = String(b.linen_name || '').trim().replace(/\s+/g, ' ');
    if (['ADD', 'EDIT'].includes(type) && !name) throw bad('Nama linen wajib diisi');
    if (name.length > 150) throw bad('Nama linen maksimal 150 karakter');

    conn = await ikmPool.getConnection();
    await conn.beginTransaction();
    // Kunci per RS supaya klik dobel tidak membuat dua request yang sama
    await conn.query('SELECT id FROM mst_hospital WHERE id = ? FOR UPDATE', [hid]);

    const unitOf = async (id, fallback) => {
      const [u] = await conn.query('SELECT id FROM mst_unit WHERE id = ? AND is_active = 1', [Number(id) || 0]);
      return u[0]?.id ?? fallback;
    };

    let row;
    if (type === 'ADD') {
      if (!['SEWA', 'MILIK_RS'].includes(b.ownership_type)) throw bad('Pilih Linen Sewa atau Milik RS');
      const sewa = b.ownership_type === 'SEWA';
      const rooms = await parseRooms(conn, hid, b.rooms);
      if (sewa && !rooms.length) throw bad('Isi jumlah yang dibutuhkan minimal di satu unit');
      let linenId = null;
      if (Number(b.linen_id)) {
        const [m] = await conn.query('SELECT id FROM mst_linen WHERE id = ?', [Number(b.linen_id)]);
        linenId = m[0]?.id ?? null;
      }
      const [dupPending] = await conn.query(
        `SELECT id FROM tr_hospital_linen_request WHERE hospital_id = ? AND request_type = 'ADD' AND status = 'PENDING'
            AND ownership_type = ? AND LOWER(linen_name) = LOWER(?) LIMIT 1`, [hid, b.ownership_type, name]);
      if (dupPending.length) throw bad('Request untuk linen ini sudah ada dan masih menunggu persetujuan', 409);
      // Linen sewa yang sudah ada tetap boleh diminta lagi (tambah jumlah); linen RS cukup sekali
      if (!sewa) {
        const [exist] = await conn.query(
          `SELECT hl.id, hl.is_active FROM mst_hospital_linen hl ${MASTER_JOIN}
            WHERE hl.hospital_id = ? AND hl.ownership_type = 'MILIK_RS' AND LOWER(${NAME_SQL}) = LOWER(?) LIMIT 1`, [hid, name]);
        if (exist.length) {
          throw bad(exist[0].is_active ? 'Linen dengan nama ini sudah ada di daftar Milik RS'
            : 'Linen dengan nama ini sudah ada tetapi nonaktif. Ajukan aktifkan kembali dari daftar.', 409);
        }
      }
      row = {
        hospital_linen_id: null, ownership_type: b.ownership_type, linen_id: linenId, linen_name: name,
        unit_id: await unitOf(b.unit_id, DEFAULT_UNIT_ID), is_commercial: !sewa && b.is_commercial ? 1 : 0, grammage: parseGrammage(b.grammage),
        rooms_json: rooms.length ? JSON.stringify(rooms) : null, before_json: null,
      };
    } else {
      const [found] = await conn.query(
        `SELECT hl.id, hl.linen_id, hl.ownership_type, hl.unit_id, hl.is_commercial, hl.grammage, hl.is_active, ${NAME_SQL} AS linen_name
           FROM mst_hospital_linen hl ${MASTER_JOIN} WHERE hl.id = ? AND hl.hospital_id = ?`, [Number(b.hospital_linen_id) || 0, hid]);
      const cur = found[0];
      if (!cur) throw bad('Linen tidak ditemukan', 404);
      const sewa = cur.ownership_type === 'SEWA';
      if (sewa && type !== 'EDIT') throw bad('Linen sewa hanya bisa diubah nama dan gramasinya. Pengurangan lewat BAST.', 403);
      if (type === 'DEACTIVATE' && !cur.is_active) throw bad('Linen ini sudah nonaktif');
      if (type === 'ACTIVATE' && cur.is_active) throw bad('Linen ini sudah aktif');
      const [pend] = await conn.query(
        "SELECT id FROM tr_hospital_linen_request WHERE hospital_linen_id = ? AND status = 'PENDING' LIMIT 1", [cur.id]);
      if (pend.length) throw bad('Linen ini masih punya request yang menunggu persetujuan', 409);

      const isEdit = type === 'EDIT';
      const curGrammage = Number(cur.grammage) || null;
      row = {
        hospital_linen_id: cur.id, ownership_type: cur.ownership_type, linen_id: cur.linen_id,
        linen_name: isEdit ? name : cur.linen_name,
        unit_id: isEdit && !sewa ? await unitOf(b.unit_id, cur.unit_id) : cur.unit_id,
        is_commercial: isEdit && !sewa ? (b.is_commercial ? 1 : 0) : cur.is_commercial,
        grammage: isEdit ? parseGrammage(b.grammage) ?? curGrammage : null,
        rooms_json: null,
        before_json: JSON.stringify({ linen_name: cur.linen_name, unit_id: cur.unit_id, is_commercial: cur.is_commercial, grammage: curGrammage, is_active: cur.is_active }),
      };
      if (isEdit && row.linen_name === cur.linen_name && Number(row.unit_id) === Number(cur.unit_id)
        && Number(row.is_commercial) === Number(cur.is_commercial) && row.grammage === curGrammage) throw bad('Belum ada yang diubah');
    }

    const [r] = await conn.query('INSERT INTO tr_hospital_linen_request SET ?, created_at = NOW()', [{
      hospital_id: hid, request_type: type, ...row, notes,
      requested_by_id: String(req.user.userUnitId || req.user.username || ''),
      requested_by_name: String(req.user.nurseName || req.user.fullName || 'Tim Linen RS').slice(0, 150),
    }]);
    await conn.commit();
    res.status(201).json({ success: true, id: r.insertId });
    notifyChanged(req, hid);
  } catch (e) {
    if (conn) await conn.rollback().catch(() => {});
    fail(res, e, 'createRequest');
  } finally {
    conn?.release();
  }
};

// POST /master-linen/requests/:id/cancel — hanya yang belum diproses
export const cancelRequest = async (req, res) => {
  try {
    const [r] = await ikmPool.query(
      `UPDATE tr_hospital_linen_request SET status = 'CANCELLED', processed_at = NOW(), processed_by_id = ?, processed_by_name = ?
        WHERE id = ? AND hospital_id = ? AND status = 'PENDING'`,
      [String(req.user.userUnitId || req.user.username || ''), String(req.user.nurseName || req.user.fullName || 'Tim Linen RS').slice(0, 150),
        req.params.id, Number(req.user.id)]);
    if (!r.affectedRows) throw bad('Request tidak ditemukan atau sudah diproses', 409);
    res.json({ success: true });
    notifyChanged(req, req.user.id);
  } catch (e) { fail(res, e, 'cancelRequest'); }
};
