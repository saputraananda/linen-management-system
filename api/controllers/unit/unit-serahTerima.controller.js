import { ikmPool, mainPool } from '../../db/pool.js';
import { getSignatureUrl } from '../../middleware/upload.js';
import { parsePaging, buildPagination, offsetOf } from '../../utils/paging.js';
import { getRoomSignState } from '../../utils/roomSign.js';

// Riwayat Serah Terima Linen untuk Tim Unit (hanya baca).
// Perawat unit (punya userUnitId) hanya melihat baris ruangan yang di-assign ke dirinya.
// Akun unit bersama (tanpa userUnitId) melihat seluruh transaksi rumah sakitnya.

const toTitleCase = (str) => {
  if (!str) return '';
  return str.trim().toLowerCase().split(/\s+/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
};

/** null = tanpa pembatasan ruangan; array = hanya ruangan itu (array kosong = tidak melihat apa pun) */
const roomScope = (req) => (req.user.userUnitId ? (req.user.roomIds || []) : null);

/** Data berat/tagihan level rumah sakit tidak relevan untuk tampilan per ruangan, dan kg admin tidak pernah dibuka ke klien LMS */
const cleanTransaction = (row, scoped) => {
  if (!row || typeof row !== 'object') return row;
  const { total_kg_admin, ...rest } = row;
  if (scoped) {
    rest.total_kg_valet = null;
    rest.kg_total = null;
    rest.kg_agreement = null;
    rest.billing_by_kg = null;
  }
  return rest;
};

const withSignatures = (tx) => ({
  ...tx,
  signature_valet_pickup: getSignatureUrl(tx.signature_valet_pickup),
  signature_hospital_pickup: getSignatureUrl(tx.signature_hospital_pickup),
  signature_assistant_pickup: getSignatureUrl(tx.signature_assistant_pickup),
  signature_valet_delivery: getSignatureUrl(tx.signature_valet_delivery),
  signature_hospital_delivery: getSignatureUrl(tx.signature_hospital_delivery),
  signature_assistant_delivery: getSignatureUrl(tx.signature_assistant_delivery)
});

const loadEmployeeMap = async () => {
  const [employees] = await mainPool.query(`SELECT employee_id, full_name AS employee_name FROM mst_employee`);
  return new Map(employees.map(emp => [emp.employee_id, emp.employee_name]));
};

const emptyPage = (req) => {
  const pagination = buildPagination(parsePaging(req.query), 0);
  return { success: true, data: [], pagination };
};

export const getUnitTransactions = async (req, res) => {
  try {
    const hospitalId = req.user.id;
    const { startDate, endDate, status, search } = req.query;
    if (!hospitalId) {
      return res.status(400).json({ success: false, message: 'ID Rumah Sakit tidak valid' });
    }

    const rooms = roomScope(req);
    if (rooms && rooms.length === 0) return res.status(200).json(emptyPage(req));

    let matchedEmployeeIds = [];
    if (search) {
      const [emps] = await mainPool.query(`SELECT employee_id FROM mst_employee WHERE full_name LIKE ?`, [`%${search}%`]);
      matchedEmployeeIds = emps.map(e => e.employee_id);
    }

    // Hitungan item mengikuti ruangan yang boleh dilihat
    const roomCond = rooms ? ' AND d.room_id IN (?)' : '';
    const selectSql = `
      SELECT t.*, h.hospital_name, h.billing_by_kg, h.allow_express, h.kg_agreement,
        CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total,
        (SELECT COUNT(*) FROM tr_linen_transaction_detail d WHERE d.transaction_id = t.id${roomCond}) AS total_items,
        (SELECT COALESCE(SUM(qty_kotor), 0) FROM tr_linen_transaction_detail d WHERE d.transaction_id = t.id${roomCond}) AS total_qty_kotor,
        (SELECT COALESCE(SUM(qty_bersih), 0) FROM tr_linen_transaction_detail d WHERE d.transaction_id = t.id${roomCond}) AS total_qty_bersih,
        (SELECT a.role FROM tr_linen_transaction_audit a WHERE a.transaction_id = t.id ORDER BY a.id LIMIT 1) AS first_actor_role`;
    const selectParams = rooms ? [rooms, rooms, rooms] : [];

    let from = `
      FROM tr_linen_transaction t
      INNER JOIN mst_hospital h ON t.hospital_id = h.id
      WHERE t.hospital_id = ?
    `;
    const params = [hospitalId];

    if (rooms) {
      from += ` AND EXISTS (SELECT 1 FROM tr_linen_transaction_detail rd WHERE rd.transaction_id = t.id AND rd.room_id IN (?))`;
      params.push(rooms);
    }
    if (startDate) { from += ` AND DATE(t.pickup_date) >= ?`; params.push(startDate); }
    if (endDate) { from += ` AND DATE(t.pickup_date) <= ?`; params.push(endDate); }
    if (status) { from += ` AND t.status = ?`; params.push(status); }

    if (search) {
      const w = `%${search}%`;
      if (matchedEmployeeIds.length > 0) {
        from += ` AND (t.form_number LIKE ? OR t.notes LIKE ? OR t.hospital_staff_pickup LIKE ? OR t.hospital_staff_delivery LIKE ? OR t.hospital_assistant_pickup LIKE ? OR t.hospital_assistant_delivery LIKE ? OR t.user_pickup IN (?) OR t.user_delivery IN (?))`;
        params.push(w, w, w, w, w, w, matchedEmployeeIds, matchedEmployeeIds);
      } else {
        from += ` AND (t.form_number LIKE ? OR t.notes LIKE ? OR t.hospital_staff_pickup LIKE ? OR t.hospital_staff_delivery LIKE ? OR t.hospital_assistant_pickup LIKE ? OR t.hospital_assistant_delivery LIKE ?)`;
        params.push(w, w, w, w, w, w);
      }
    }

    const [[{ total }]] = await ikmPool.query(`SELECT COUNT(*) AS total ${from}`, params);
    const pagination = buildPagination(parsePaging(req.query), total);
    const [transactions] = await ikmPool.query(
      `${selectSql} ${from} ORDER BY t.pickup_date DESC, t.id DESC LIMIT ? OFFSET ?`,
      [...selectParams, ...params, pagination.limit, offsetOf(pagination)]
    );

    const empMap = await loadEmployeeMap();
    const data = transactions.map(tx => ({
      ...withSignatures(cleanTransaction(tx, !!rooms)),
      user_pickup_name: toTitleCase(empMap.get(tx.user_pickup) || ''),
      user_delivery_name: tx.user_delivery ? toTitleCase(empMap.get(tx.user_delivery) || '') : null
    }));

    return res.status(200).json({ success: true, data, pagination });
  } catch (error) {
    console.error('Error getting unit transactions:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat riwayat transaksi', error: error.message });
  }
};

export const getUnitTransactionDetail = async (req, res) => {
  try {
    const { id } = req.params;
    const hospitalId = req.user.id;
    if (!hospitalId) {
      return res.status(400).json({ success: false, message: 'ID Rumah Sakit tidak valid' });
    }

    const rooms = roomScope(req);
    const notFound = () => res.status(404).json({ success: false, message: 'Transaksi tidak ditemukan' });
    if (rooms && rooms.length === 0) return notFound();

    const [transactions] = await ikmPool.query(
      `SELECT t.*, h.hospital_name, h.billing_by_kg, h.allow_express, h.kg_agreement,
              CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total
       FROM tr_linen_transaction t
       INNER JOIN mst_hospital h ON t.hospital_id = h.id
       WHERE t.id = ? AND t.hospital_id = ?`,
      [id, hospitalId]
    );
    if (transactions.length === 0) return notFound();

    const [details] = await ikmPool.query(
      `SELECT td.*,
              l.linen_name, l.linen_code,
              hl.unit, hl.hospital_linen_name, hl.ownership_type,
              s.size_name, c.color_name, m.material_name,
              r.room_name
       FROM tr_linen_transaction_detail td
       INNER JOIN mst_hospital_linen hl ON td.hospital_linen_id = hl.id
       INNER JOIN mst_linen l ON hl.linen_id = l.id
       LEFT JOIN mst_size s ON l.size_id = s.id
       LEFT JOIN mst_color c ON l.color_id = c.id
       LEFT JOIN mst_material m ON l.material_id = m.id
       LEFT JOIN mst_rooms_rs r ON td.room_id = r.id
       WHERE td.transaction_id = ?${rooms ? ' AND td.room_id IN (?)' : ''}
       ORDER BY l.linen_name ASC`,
      rooms ? [id, rooms] : [id]
    );

    // Transaksi tanpa satu pun baris untuk ruangan ini dianggap bukan milik unit
    if (rooms && details.length === 0) return notFound();

    const empMap = await loadEmployeeMap();
    const transaction = withSignatures(cleanTransaction(transactions[0], !!rooms));
    transaction.user_pickup_name = toTitleCase(empMap.get(transaction.user_pickup) || '');
    transaction.user_delivery_name = transaction.user_delivery ? toTitleCase(empMap.get(transaction.user_delivery) || '') : null;

    // Surat Jalan Kurang Kirim: untuk perawat hanya yang memuat linen ruangannya
    const [deliveries] = await ikmPool.query(
      `SELECT d.*,
         (SELECT SUM(dd.qty_delivered) FROM tr_kurang_kirim_delivery_detail dd
           WHERE dd.delivery_id = d.id${rooms ? ' AND dd.room_id IN (?)' : ''}) AS total_qty_delivered
       FROM tr_kurang_kirim_delivery d
       WHERE d.transaction_id = ?${rooms ? ' AND EXISTS (SELECT 1 FROM tr_kurang_kirim_delivery_detail x WHERE x.delivery_id = d.id AND x.room_id IN (?))' : ''}
       ORDER BY d.delivery_date DESC, d.id DESC`,
      rooms ? [rooms, id, rooms] : [id]
    );

    const formattedDeliveries = deliveries.map(d => ({
      ...d,
      valet_name: toTitleCase(empMap.get(d.valet_id) || ''),
      signature_valet: getSignatureUrl(d.signature_valet),
      signature_hospital: getSignatureUrl(d.signature_hospital)
    }));

    // Audit log sengaja dikosongkan: snapshot-nya memuat seluruh baris transaksi (semua ruangan).
    return res.status(200).json({
      success: true,
      // TTD unit: perawat hanya melihat ruangannya sendiri
      data: {
        transaction, details, audits: [], deliveries: formattedDeliveries,
        roomSign: await getRoomSignState(ikmPool, id, { roomIds: rooms })
      }
    });
  } catch (error) {
    console.error('Error getting unit transaction detail:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat rincian transaksi', error: error.message });
  }
};

export const getUnitShortageDeliveryDetail = async (req, res) => {
  try {
    const { id } = req.params;
    const hospitalId = req.user.id;
    if (!hospitalId) {
      return res.status(400).json({ success: false, message: 'ID Rumah Sakit tidak valid' });
    }

    const rooms = roomScope(req);
    const notFound = () => res.status(404).json({ success: false, message: 'Surat Jalan tidak ditemukan' });
    if (rooms && rooms.length === 0) return notFound();

    const [headers] = await ikmPool.query(
      `SELECT d.*, t.form_number AS original_form_number, t.pickup_date AS original_pickup_date,
              t.total_kg_valet, t.is_express, h.kg_agreement,
              CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total,
              h.hospital_name, h.address AS hospital_address
       FROM tr_kurang_kirim_delivery d
       INNER JOIN tr_linen_transaction t ON d.transaction_id = t.id
       INNER JOIN mst_hospital h ON t.hospital_id = h.id
       WHERE d.id = ? AND t.hospital_id = ?`,
      [id, hospitalId]
    );
    if (headers.length === 0) return notFound();

    const [details] = await ikmPool.query(
      `SELECT dd.*,
              l.linen_name, l.linen_code,
              hl.unit, hl.hospital_linen_name, hl.grammage,
              s.size_name, c.color_name, m.material_name,
              r.room_name
       FROM tr_kurang_kirim_delivery_detail dd
       INNER JOIN mst_hospital_linen hl ON dd.hospital_linen_id = hl.id
       INNER JOIN mst_linen l ON hl.linen_id = l.id
       LEFT JOIN mst_size s ON l.size_id = s.id
       LEFT JOIN mst_color c ON l.color_id = c.id
       LEFT JOIN mst_material m ON l.material_id = m.id
       LEFT JOIN mst_rooms_rs r ON dd.room_id = r.id
       WHERE dd.delivery_id = ?${rooms ? ' AND dd.room_id IN (?)' : ''}
       ORDER BY l.linen_name ASC`,
      rooms ? [id, rooms] : [id]
    );
    if (rooms && details.length === 0) return notFound();

    const header = headers[0];
    if (rooms) {
      header.total_kg_valet = null;
      header.kg_total = null;
      header.kg_agreement = null;
    }
    const empMap = await loadEmployeeMap();
    header.valet_name = toTitleCase(empMap.get(header.valet_id) || '');
    header.signature_valet = getSignatureUrl(header.signature_valet);
    header.signature_hospital = getSignatureUrl(header.signature_hospital);

    return res.status(200).json({ success: true, data: { delivery: header, details } });
  } catch (error) {
    console.error('Error getting unit shortage delivery detail:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat rincian Surat Jalan', error: error.message });
  }
};

// ─────────────────────────────────────────────────────────────────────────────
// Unduh Rekap untuk unit (format sama dengan Unduh Rekap di SuperApp Serah Terima Linen),
// dibatasi ke ruangan unit yang login. Akun unit bersama (tanpa userUnitId) = seluruh RS.
// Harga cuci/sewa TIDAK dikirim ke RS/unit — rekap mereka hanya berisi jumlah (pcs/kg).
// ─────────────────────────────────────────────────────────────────────────────

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const linenDisplay = (row) => {
  const parts = [row.master_linen_name, row.size_name, row.color_name, row.material_name].filter(Boolean);
  return { ...row, linen_display_name: row.hospital_linen_name || parts.join(' ') };
};

/** Validasi periode + ambil RS & label unit. Mengembalikan null bila respons sudah dikirim. */
const loadRekapScope = async (req, res, scopeFn, withFirstBast = false) => {
  const { startDate, endDate } = req.query;
  if (!ISO_DATE.test(startDate || '') || !ISO_DATE.test(endDate || '') || startDate > endDate) {
    res.status(400).json({ success: false, message: 'Tanggal awal dan akhir harus diisi' });
    return null;
  }
  const hospitalId = Number(req.user.id);
  const rooms = scopeFn(req);
  const [hospitals] = await ikmPool.query(
    `SELECT h.id, h.hospital_name${withFirstBast
      ? `, (SELECT DATE_FORMAT(MIN(b.bast_date), '%Y-%m-%d') FROM tr_bast_linen_sewa b WHERE b.hospital_id = h.id) AS first_bast_date`
      : ''}
     FROM mst_hospital h WHERE h.id = ?`,
    [hospitalId]
  );
  if (!hospitals.length) {
    res.status(404).json({ success: false, message: 'Rumah sakit tidak ditemukan' });
    return null;
  }
  let unitName = null;
  if (rooms) {
    if (!rooms.length) {
      res.status(400).json({ success: false, message: 'Akun ini belum memiliki ruangan' });
      return null;
    }
    const [rr] = await ikmPool.query('SELECT room_name FROM mst_rooms_rs WHERE id IN (?) ORDER BY room_name', [rooms]);
    unitName = rr.map((r) => r.room_name).join(', ') || null;
  }
  return { startDate, endDate, hospitalId, rooms, hospital: { ...hospitals[0], unit_name: unitName } };
};

const LINEN_SELECT = `
  SELECT hl.id AS hospital_linen_id, hl.hospital_id, hl.hospital_linen_name, hl.ownership_type,
         hl.grammage,
         l.linen_name AS master_linen_name, sz.size_name, cl.color_name, mt.material_name`;
const LINEN_FROM = `
  FROM mst_hospital_linen hl
  LEFT JOIN mst_linen l ON l.id = hl.linen_id
  LEFT JOIN mst_size sz ON l.size_id = sz.id
  LEFT JOIN mst_color cl ON l.color_id = cl.id
  LEFT JOIN mst_material mt ON l.material_id = mt.id`;

/** GET /api/unit/serah-terima/rekap/cuci?startDate&endDate&ownership_type=SEWA|MILIK_RS */
// scopeFn: req -> null (seluruh RS) | array id ruangan
const rekapCuciHandler = (scopeFn) => async (req, res) => {
  try {
    const scope = await loadRekapScope(req, res, scopeFn);
    if (!scope) return;
    const { startDate, endDate, hospitalId, rooms, hospital } = scope;
    const ownership = ['SEWA', 'MILIK_RS'].includes(req.query.ownership_type) ? req.query.ownership_type : null;

    // Linen unit: yang terdaftar di ruangan unit atau pernah dicuci dari ruangan unit
    let linenSql = `${LINEN_SELECT} ${LINEN_FROM}
      WHERE hl.is_active = 1 AND COALESCE(hl.is_commercial, 0) = 0 AND hl.hospital_id = ?`;
    const linenParams = [hospitalId];
    if (ownership) { linenSql += ' AND hl.ownership_type = ?'; linenParams.push(ownership); }
    if (rooms) {
      linenSql += ` AND (EXISTS (SELECT 1 FROM mst_hospital_linen_rooms hlr WHERE hlr.hospital_linen_id = hl.id AND hlr.room_id IN (?))
        OR EXISTS (SELECT 1 FROM tr_linen_transaction_detail rd WHERE rd.hospital_linen_id = hl.id AND rd.room_id IN (?)))`;
      linenParams.push(rooms, rooms);
    }
    linenSql += ' ORDER BY hl.hospital_linen_name ASC, l.linen_name ASC';
    const [linens] = await ikmPool.query(linenSql, linenParams);

    const [transactions] = await ikmPool.query(
      `SELECT tr.hospital_id, DATE_FORMAT(tr.pickup_date, '%Y-%m-%d') AS tx_date, d.hospital_linen_id,
              SUM(d.qty_kotor) AS total_qty_kotor, SUM(d.qty_bersih) AS total_qty_bersih
       FROM tr_linen_transaction tr
       JOIN tr_linen_transaction_detail d ON d.transaction_id = tr.id
       WHERE tr.hospital_id = ? AND tr.pickup_date >= ? AND tr.pickup_date <= ?${rooms ? ' AND d.room_id IN (?)' : ''}
       GROUP BY tr.hospital_id, DATE_FORMAT(tr.pickup_date, '%Y-%m-%d'), d.hospital_linen_id`,
      [hospitalId, `${startDate} 00:00:00`, `${endDate} 23:59:59`, ...(rooms ? [rooms] : [])]
    );

    return res.json({ success: true, hospitals: [hospital], linens: linens.map(linenDisplay), transactions });
  } catch (error) {
    console.error('Error unit rekap cuci:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat rekap cuci linen' });
  }
};

/** GET /api/unit/serah-terima/rekap/sewa?startDate&endDate */
const rekapSewaHandler = (scopeFn) => async (req, res) => {
  try {
    const scope = await loadRekapScope(req, res, scopeFn, true);
    if (!scope) return;
    const { startDate, endDate, hospitalId, rooms, hospital } = scope;

    // stock_in_rs = stok ruangan unit (dipakai hanya untuk RS yang belum memakai BAST)
    const stockSql = rooms
      ? '(SELECT COALESCE(SUM(hlr.stock_in_rs), 0) FROM mst_hospital_linen_rooms hlr WHERE hlr.hospital_linen_id = hl.id AND hlr.room_id IN (?))'
      : 'hl.stock_in_rs';
    let linenSql = `${LINEN_SELECT}, ${stockSql} AS stock_in_rs ${LINEN_FROM}
      WHERE hl.is_active = 1 AND COALESCE(hl.is_commercial, 0) = 0 AND hl.ownership_type = 'SEWA' AND hl.hospital_id = ?`;
    const linenParams = rooms ? [rooms, hospitalId] : [hospitalId];
    if (rooms) {
      linenSql += ` AND (EXISTS (SELECT 1 FROM mst_hospital_linen_rooms hlr WHERE hlr.hospital_linen_id = hl.id AND hlr.room_id IN (?))
        OR EXISTS (SELECT 1 FROM tr_bast_linen_sewa_detail bd JOIN tr_bast_linen_sewa bb ON bb.id = bd.bast_id
                   WHERE bd.hospital_linen_id = hl.id AND COALESCE(bd.room_id, bb.room_id) IN (?))
        OR EXISTS (SELECT 1 FROM tr_linen_transaction_detail rd WHERE rd.hospital_linen_id = hl.id AND rd.room_id IN (?)))`;
      linenParams.push(rooms, rooms, rooms);
    }
    linenSql += ' ORDER BY hl.hospital_linen_name ASC, l.linen_name ASC';
    const [linens] = await ikmPool.query(linenSql, linenParams);

    const [movements] = await ikmPool.query(
      `SELECT b.hospital_id, d.hospital_linen_id, DATE_FORMAT(b.bast_date, '%Y-%m-%d') AS move_date,
              COALESCE(SUM(d.qty_pengiriman), 0) AS qty_pengiriman,
              COALESCE(SUM(d.qty_penarikan), 0) AS qty_penarikan
       FROM tr_bast_linen_sewa b
       JOIN tr_bast_linen_sewa_detail d ON d.bast_id = b.id
       WHERE b.hospital_id = ? AND b.bast_date <= ?${rooms ? ' AND COALESCE(d.room_id, b.room_id) IN (?)' : ''}
       GROUP BY b.hospital_id, d.hospital_linen_id, DATE_FORMAT(b.bast_date, '%Y-%m-%d')`,
      [hospitalId, `${endDate} 23:59:59`, ...(rooms ? [rooms] : [])]
    );

    const [usage] = await ikmPool.query(
      `SELECT tr.hospital_id, d.hospital_linen_id, DATE_FORMAT(tr.pickup_date, '%Y-%m-%d') AS tx_date,
              COALESCE(SUM(d.qty_kotor), 0) AS total_qty_kotor
       FROM tr_linen_transaction tr
       JOIN tr_linen_transaction_detail d ON d.transaction_id = tr.id
       JOIN mst_hospital_linen hl ON hl.id = d.hospital_linen_id
       WHERE tr.hospital_id = ? AND hl.ownership_type = 'SEWA' AND COALESCE(hl.is_commercial, 0) = 0
         AND tr.pickup_date >= ? AND tr.pickup_date <= ?${rooms ? ' AND d.room_id IN (?)' : ''}
       GROUP BY tr.hospital_id, d.hospital_linen_id, DATE_FORMAT(tr.pickup_date, '%Y-%m-%d')`,
      [hospitalId, `${startDate} 00:00:00`, `${endDate} 23:59:59`, ...(rooms ? [rooms] : [])]
    );

    return res.json({ success: true, hospitals: [hospital], linens: linens.map(linenDisplay), movements, usage });
  } catch (error) {
    console.error('Error unit rekap sewa:', error);
    return res.status(500).json({ success: false, message: 'Gagal memuat rekap sewa linen' });
  }
};

// Unit: hanya ruangan unit (akun unit bersama = seluruh RS)
export const getUnitRekapCuci = rekapCuciHandler(roomScope);
export const getUnitRekapSewa = rekapSewaHandler(roomScope);
// Tim Linen RS: seluruh ruangan rumah sakitnya
export const getRsRekapCuci = rekapCuciHandler(() => null);
export const getRsRekapSewa = rekapSewaHandler(() => null);
