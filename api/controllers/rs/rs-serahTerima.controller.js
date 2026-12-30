import { ikmPool, mainPool } from '../../db/pool.js';
import { syncKomersilChild } from '../../utils/komersilChild.js';
import { getSignatureUrl } from '../../middleware/upload.js';
import { parsePaging, buildPagination, offsetOf } from '../../utils/paging.js';
import { getRoomSignState } from '../../utils/roomSign.js';

// Helper to format string to Capital Each Word (Title Case)
const toTitleCase = (str) => {
  if (!str) return '';
  return str
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
};

/** Never expose admin kg weighing to LMS clients */
const stripAdminKg = (row) => {
  if (!row || typeof row !== 'object') return row;
  const { total_kg_admin, ...rest } = row;
  return rest;
};

const stripAdminKgFromJson = (value) => {
  if (value == null) return value;
  let parsed = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return value;
    }
  }
  if (parsed && typeof parsed === 'object') {
    if (parsed.transaction) {
      parsed = { ...parsed, transaction: stripAdminKg(parsed.transaction) };
    } else {
      parsed = stripAdminKg(parsed);
    }
  }
  return typeof value === 'string' ? JSON.stringify(parsed) : parsed;
};

const sanitizeAuditRow = (audit) => {
  if (!audit) return audit;
  return {
    ...audit,
    old_values: stripAdminKgFromJson(audit.old_values),
    new_values: stripAdminKgFromJson(audit.new_values)
  };
};

/**
 * Get list of completed and in-progress transactions for this hospital
 */
export const getTransactions = async (req, res) => {
  try {
    const hospitalId = req.user.id;
    const { startDate, endDate, status, search } = req.query;

    if (!hospitalId) {
      return res.status(400).json({
        success: false,
        message: "ID Rumah Sakit tidak valid"
      });
    }

    // Lookup employee IDs if search query is provided
    let matchedEmployeeIds = [];
    if (search) {
      const [emps] = await mainPool.query(
        `SELECT employee_id FROM mst_employee WHERE full_name LIKE ?`,
        [`%${search}%`]
      );
      matchedEmployeeIds = emps.map(e => e.employee_id);
    }

    const selectSql = `
      SELECT t.*, h.hospital_name, h.billing_by_kg, h.allow_express, h.kg_agreement,
        CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total,
        (SELECT COUNT(*) FROM tr_linen_transaction_detail d WHERE d.transaction_id = t.id) as total_items,
        (SELECT COALESCE(SUM(qty_kotor), 0) FROM tr_linen_transaction_detail d WHERE d.transaction_id = t.id) as total_qty_kotor,
        (SELECT COALESCE(SUM(qty_bersih), 0) FROM tr_linen_transaction_detail d WHERE d.transaction_id = t.id) as total_qty_bersih,
        (SELECT a.role FROM tr_linen_transaction_audit a WHERE a.transaction_id = t.id ORDER BY a.id LIMIT 1) AS first_actor_role`;
    // Bagian FROM ... WHERE dipakai bersama oleh COUNT(*) dan query data
    let query = `
      FROM tr_linen_transaction t
      INNER JOIN mst_hospital h ON t.hospital_id = h.id
      WHERE t.hospital_id = ?
    `;
    const params = [hospitalId];

    if (startDate) {
      query += ` AND DATE(t.pickup_date) >= ?`;
      params.push(startDate);
    }

    if (endDate) {
      query += ` AND DATE(t.pickup_date) <= ?`;
      params.push(endDate);
    }

    if (status) {
      query += ` AND t.status = ?`;
      params.push(status);
    }

    if (search) {
      const searchWildcard = `%${search}%`;
      if (matchedEmployeeIds.length > 0) {
        query += ` AND (t.form_number LIKE ? OR t.notes LIKE ? OR t.hospital_staff_pickup LIKE ? OR t.hospital_staff_delivery LIKE ? OR t.hospital_assistant_pickup LIKE ? OR t.hospital_assistant_delivery LIKE ? OR t.user_pickup IN (?) OR t.user_delivery IN (?))`;
        params.push(searchWildcard, searchWildcard, searchWildcard, searchWildcard, searchWildcard, searchWildcard, matchedEmployeeIds, matchedEmployeeIds);
      } else {
        query += ` AND (t.form_number LIKE ? OR t.notes LIKE ? OR t.hospital_staff_pickup LIKE ? OR t.hospital_staff_delivery LIKE ? OR t.hospital_assistant_pickup LIKE ? OR t.hospital_assistant_delivery LIKE ?)`;
        params.push(searchWildcard, searchWildcard, searchWildcard, searchWildcard, searchWildcard, searchWildcard);
      }
    }

    const [[{ total }]] = await ikmPool.query(`SELECT COUNT(*) AS total ${query}`, params);
    const pagination = buildPagination(parsePaging(req.query), total);
    const [transactions] = await ikmPool.query(
      `${selectSql} ${query} ORDER BY t.pickup_date DESC, t.id DESC LIMIT ? OFFSET ?`,
      [...params, pagination.limit, offsetOf(pagination)]
    );

    // Fetch employee name lookup
    const [employees] = await mainPool.query(
      `SELECT employee_id, full_name as employee_name FROM mst_employee`
    );
    const empMap = new Map(employees.map(emp => [emp.employee_id, emp.employee_name]));

    const formattedTransactions = transactions.map(tx => ({
      ...stripAdminKg(tx),
      user_pickup_name: toTitleCase(empMap.get(tx.user_pickup) || ''),
      user_delivery_name: tx.user_delivery ? toTitleCase(empMap.get(tx.user_delivery) || '') : null,
      signature_valet_pickup: getSignatureUrl(tx.signature_valet_pickup),
      signature_hospital_pickup: getSignatureUrl(tx.signature_hospital_pickup),
      signature_assistant_pickup: getSignatureUrl(tx.signature_assistant_pickup),
      signature_valet_delivery: getSignatureUrl(tx.signature_valet_delivery),
      signature_hospital_delivery: getSignatureUrl(tx.signature_hospital_delivery),
      signature_assistant_delivery: getSignatureUrl(tx.signature_assistant_delivery)
    }));

    return res.status(200).json({
      success: true,
      data: formattedTransactions,
      pagination
    });
  } catch (error) {
    console.error("Error getting RS transactions:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memuat riwayat transaksi",
      error: error.message
    });
  }
};

/**
 * Get detailed transaction items, audits, and shortage deliveries (Surat Jalan)
 */
export const getTransactionDetail = async (req, res) => {
  try {
    const { id } = req.params;
    const hospitalId = req.user.id;

    if (!hospitalId) {
      return res.status(400).json({
        success: false,
        message: "ID Rumah Sakit tidak valid"
      });
    }

    // Fetch transaction header, making sure it belongs to the authenticated hospital
    const [transactions] = await ikmPool.query(
      `SELECT t.*, h.hospital_name, h.billing_by_kg, h.allow_express, h.kg_agreement,
              CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total
       FROM tr_linen_transaction t
       INNER JOIN mst_hospital h ON t.hospital_id = h.id
       WHERE t.id = ? AND t.hospital_id = ?`,
      [id, hospitalId]
    );

    if (transactions.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Transaksi tidak ditemukan"
      });
    }

    const transaction = stripAdminKg(transactions[0]);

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
       WHERE td.transaction_id = ?
       ORDER BY l.linen_name ASC`,
      [id]
    );

    // Fetch employee names
    const [employees] = await mainPool.query(
      `SELECT employee_id, full_name as employee_name 
       FROM mst_employee 
       WHERE employee_id IN (?, ?)`,
      [transaction.user_pickup, transaction.user_delivery || 0]
    );
    const empMap = new Map(employees.map(emp => [emp.employee_id, emp.employee_name]));

    transaction.user_pickup_name = toTitleCase(empMap.get(transaction.user_pickup) || '');
    transaction.user_delivery_name = transaction.user_delivery ? toTitleCase(empMap.get(transaction.user_delivery) || '') : null;
    transaction.signature_valet_pickup = getSignatureUrl(transaction.signature_valet_pickup);
    transaction.signature_hospital_pickup = getSignatureUrl(transaction.signature_hospital_pickup);
    transaction.signature_assistant_pickup = getSignatureUrl(transaction.signature_assistant_pickup);
    transaction.signature_valet_delivery = getSignatureUrl(transaction.signature_valet_delivery);
    transaction.signature_hospital_delivery = getSignatureUrl(transaction.signature_hospital_delivery);
    transaction.signature_assistant_delivery = getSignatureUrl(transaction.signature_assistant_delivery);

    // Fetch audits
    const [audits] = await ikmPool.query(
      `SELECT * FROM tr_linen_transaction_audit 
       WHERE transaction_id = ? 
       ORDER BY created_at ASC`,
      [id]
    );

    const auditUserIds = audits
      .filter(a => a.action !== 'RUMAH_SAKIT')
      .map(a => a.user_id)
      .filter(uid => uid !== null && uid !== undefined);
    if (auditUserIds.length > 0) {
      const [auditEmployees] = await mainPool.query(
        `SELECT employee_id, full_name as employee_name 
         FROM mst_employee 
         WHERE employee_id IN (?)`,
        [auditUserIds]
      );
      const auditEmpMap = new Map(auditEmployees.map(emp => [emp.employee_id, emp.employee_name]));
      audits.forEach(a => {
        if (a.action !== 'RUMAH_SAKIT' && a.user_id && auditEmpMap.has(a.user_id)) {
          a.full_name = toTitleCase(auditEmpMap.get(a.user_id));
        } else if (a.action === 'RUMAH_SAKIT') {
          a.full_name = toTitleCase(a.full_name || 'Rumah Sakit');
        }
      });
    } else {
      audits.forEach(a => {
        if (a.action === 'RUMAH_SAKIT') {
          a.full_name = toTitleCase(a.full_name || 'Rumah Sakit');
        }
      });
    }

    // Fetch historical shortage deliveries (Surat Jalan Kurang Kirim)
    const queryDeliveries = `
      SELECT d.*, 
        (SELECT SUM(dd.qty_delivered) FROM tr_kurang_kirim_delivery_detail dd WHERE dd.delivery_id = d.id) as total_qty_delivered
      FROM tr_kurang_kirim_delivery d
      WHERE d.transaction_id = ?
      ORDER BY d.delivery_date DESC, d.id DESC
    `;
    const [deliveries] = await ikmPool.query(queryDeliveries, [id]);

    // Format valet name for deliveries
    const [allEmployees] = await mainPool.query(
      `SELECT employee_id, full_name as employee_name FROM mst_employee`
    );
    const allEmpMap = new Map(allEmployees.map(emp => [emp.employee_id, emp.employee_name]));

    const formattedDeliveries = deliveries.map(d => ({
      ...d,
      valet_name: toTitleCase(allEmpMap.get(d.valet_id) || ''),
      signature_valet: getSignatureUrl(d.signature_valet),
      signature_hospital: getSignatureUrl(d.signature_hospital)
    }));

    return res.status(200).json({
      success: true,
      data: {
        transaction,
        details,
        audits: audits.map(sanitizeAuditRow),
        deliveries: formattedDeliveries,
        roomSign: await getRoomSignState(ikmPool, id)
      }
    });
  } catch (error) {
    console.error("Error getting RS transaction detail:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memuat rincian transaksi",
      error: error.message
    });
  }
};

/**
 * Get details of a single shortage delivery (Surat Jalan) for hospital view
 */
export const getShortageDeliveryDetail = async (req, res) => {
  try {
    const { id } = req.params;
    const hospitalId = req.user.id;

    if (!hospitalId) {
      return res.status(400).json({
        success: false,
        message: "ID Rumah Sakit tidak valid"
      });
    }

    const queryHeader = `
      SELECT d.*, t.form_number as original_form_number, t.pickup_date as original_pickup_date,
             t.total_kg_valet, t.is_express, h.kg_agreement,
             CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total,
             h.hospital_name, h.address as hospital_address
      FROM tr_kurang_kirim_delivery d
      INNER JOIN tr_linen_transaction t ON d.transaction_id = t.id
      INNER JOIN mst_hospital h ON t.hospital_id = h.id
      WHERE d.id = ? AND t.hospital_id = ?
    `;

    const [headers] = await ikmPool.query(queryHeader, [id, hospitalId]);

    if (headers.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Surat Jalan tidak ditemukan"
      });
    }

    const header = headers[0];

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
       WHERE dd.delivery_id = ?
       ORDER BY l.linen_name ASC`,
      [id]
    );

    const [employees] = await mainPool.query(
      `SELECT employee_id, full_name as employee_name FROM mst_employee WHERE employee_id = ?`,
      [header.valet_id]
    );
    header.valet_name = toTitleCase(employees?.[0]?.employee_name || '');
    header.signature_valet = getSignatureUrl(header.signature_valet);
    header.signature_hospital = getSignatureUrl(header.signature_hospital);

    return res.status(200).json({
      success: true,
      data: {
        delivery: header,
        details
      }
    });
  } catch (error) {
    console.error("Error getting RS shortage delivery details:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memuat rincian Surat Jalan",
      error: error.message
    });
  }
};

/**
 * Update quantity kotor of a transaction detail item
 */
export const updateTransactionDetail = async (req, res) => {
  const connection = await ikmPool.getConnection();
  try {
    await connection.beginTransaction();

    const { id, detailId } = req.params;
    const { qty_kotor, notes } = req.body;
    const hospitalId = req.user.id;

    if (!hospitalId) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: "ID Rumah Sakit tidak valid" });
    }

    // 1. Fetch transaction header and verify ownership
    const [transactions] = await connection.query(
      `SELECT * FROM tr_linen_transaction WHERE id = ? AND hospital_id = ? FOR UPDATE`,
      [id, hospitalId]
    );

    if (transactions.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Transaksi tidak ditemukan" });
    }

    const transaction = transactions[0];

    // 2. Validate signatures: if valet and hospital staff have signed for delivery (finalized), editing is blocked
    if (transaction.status === 'SELESAI' && transaction.signature_valet_delivery && transaction.signature_hospital_delivery) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Transaksi sudah selesai dan ditandatangani lengkap, tidak dapat diubah."
      });
    }

    // 3. Fetch old snapshot for audit log
    const [oldDetails] = await connection.query(
      `SELECT * FROM tr_linen_transaction_detail WHERE transaction_id = ?`,
      [id]
    );
    const oldSnapshot = {
      transaction: stripAdminKg(transaction),
      details: oldDetails
    };

    // 4. Update the item
    await connection.query(
      `UPDATE tr_linen_transaction_detail 
       SET qty_kotor = ?, notes = ? 
       WHERE id = ? AND transaction_id = ?`,
      [parseInt(qty_kotor || 0), notes || null, detailId, id]
    );

    // 5. Fetch new snapshot for audit log
    const [newDetails] = await connection.query(
      `SELECT * FROM tr_linen_transaction_detail WHERE transaction_id = ?`,
      [id]
    );
    const newSnapshot = {
      transaction: stripAdminKg(transaction),
      details: newDetails
    };

    // Formulir komersil anak ikut koreksi RS
    await syncKomersilChild(connection, id);

    // 6. Log to audit trail
    await connection.query(
      `INSERT INTO tr_linen_transaction_audit 
       (transaction_id, action, user_id, username, full_name, role, old_values, new_values)
       VALUES (?, 'RUMAH_SAKIT', ?, ?, ?, 'RS', ?, ?)`,
      [
        id,
        req.user.id,
        req.user.username || 'rs_user',
        req.user.fullName || 'Rumah Sakit',
        JSON.stringify(oldSnapshot),
        JSON.stringify(newSnapshot)
      ]
    );

    await connection.commit();
    return res.status(200).json({
      success: true,
      message: "Data kotor linen berhasil diperbarui"
    });
  } catch (error) {
    await connection.rollback();
    console.error("Error updating transaction detail:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal memperbarui kuantitas kotor linen",
      error: error.message
    });
  } finally {
    connection.release();
  }
};

/**
 * Delete a transaction detail item
 */
export const deleteTransactionDetail = async (req, res) => {
  const connection = await ikmPool.getConnection();
  try {
    await connection.beginTransaction();

    const { id, detailId } = req.params;
    const hospitalId = req.user.id;

    if (!hospitalId) {
      await connection.rollback();
      return res.status(400).json({ success: false, message: "ID Rumah Sakit tidak valid" });
    }

    // 1. Fetch transaction header and verify ownership
    const [transactions] = await connection.query(
      `SELECT * FROM tr_linen_transaction WHERE id = ? AND hospital_id = ? FOR UPDATE`,
      [id, hospitalId]
    );

    if (transactions.length === 0) {
      await connection.rollback();
      return res.status(404).json({ success: false, message: "Transaksi tidak ditemukan" });
    }

    const transaction = transactions[0];

    // 2. Validate signatures: if valet and hospital staff have signed for delivery (finalized), deletion is blocked
    if (transaction.status === 'SELESAI' && transaction.signature_valet_delivery && transaction.signature_hospital_delivery) {
      await connection.rollback();
      return res.status(400).json({
        success: false,
        message: "Transaksi sudah selesai dan ditandatangani lengkap, tidak dapat dihapus."
      });
    }

    // 3. Fetch old snapshot for audit log
    const [oldDetails] = await connection.query(
      `SELECT * FROM tr_linen_transaction_detail WHERE transaction_id = ?`,
      [id]
    );
    const oldSnapshot = {
      transaction: stripAdminKg(transaction),
      details: oldDetails
    };

    // 4. Delete the item
    await connection.query(
      `DELETE FROM tr_linen_transaction_detail 
       WHERE id = ? AND transaction_id = ?`,
      [detailId, id]
    );

    // 5. Fetch new snapshot for audit log
    const [newDetails] = await connection.query(
      `SELECT * FROM tr_linen_transaction_detail WHERE transaction_id = ?`,
      [id]
    );
    const newSnapshot = {
      transaction: stripAdminKg(transaction),
      details: newDetails
    };

    // Formulir komersil anak ikut koreksi RS
    await syncKomersilChild(connection, id);

    // 6. Log to audit trail
    await connection.query(
      `INSERT INTO tr_linen_transaction_audit 
       (transaction_id, action, user_id, username, full_name, role, old_values, new_values)
       VALUES (?, 'RUMAH_SAKIT', ?, ?, ?, 'RS', ?, ?)`,
      [
        id,
        req.user.id,
        req.user.username || 'rs_user',
        req.user.fullName || 'Rumah Sakit',
        JSON.stringify(oldSnapshot),
        JSON.stringify(newSnapshot)
      ]
    );

    await connection.commit();
    return res.status(200).json({
      success: true,
      message: "Linen berhasil dihapus dari daftar"
    });
  } catch (error) {
    await connection.rollback();
    console.error("Error deleting transaction detail:", error);
    return res.status(500).json({
      success: false,
      message: "Gagal menghapus linen dari daftar",
      error: error.message
    });
  } finally {
    connection.release();
  }
};
