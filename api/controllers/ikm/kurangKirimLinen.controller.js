import { ikmPool, mainPool } from '../../db/pool.js';
import { getSignatureUrl, saveBase64Image, cleanupSignatures } from '../../middleware/upload.js';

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

// ───────────── Draft pengiriman kurang kirim (simpan sementara sebelum TTD) ─────────────
// Satu draft per formulir. Draft TIDAK mengubah qty_bersih; baru berlaku saat Surat Jalan diterbitkan.
const ensureKurangKirimDraftSchema = async () => {
    try {
        await ikmPool.query(`
      CREATE TABLE IF NOT EXISTS tr_kurang_kirim_draft (
        id bigint unsigned NOT NULL AUTO_INCREMENT,
        transaction_id bigint unsigned NOT NULL,
        payload json NOT NULL,
        saved_by_id int unsigned DEFAULT NULL,
        saved_by_name varchar(255) DEFAULT NULL,
        saved_at datetime NOT NULL,
        PRIMARY KEY (id),
        UNIQUE KEY uk_kk_draft_tx (transaction_id),
        CONSTRAINT fk_kk_draft_transaction FOREIGN KEY (transaction_id) REFERENCES tr_linen_transaction (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci`);
    } catch (e) {
        console.error('ensureKurangKirimDraftSchema:', e.message);
    }
};
ensureKurangKirimDraftSchema();

// Waktu sekarang dalam WIB (server prod berjalan di UTC)
const nowWIB = () => new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' ');

const parseDraftPayload = (raw) => {
    if (!raw) return null;
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch { return null; }
};

/** Never expose admin kg weighing to LMS clients */
const stripAdminKg = (row) => {
    if (!row || typeof row !== 'object') return row;
    const { total_kg_admin, ...rest } = row;
    return rest;
};

/**
 * Get completed transactions with remaining shortages
 */
export const getShortageTransactions = async (req, res) => {
    try {
        const { hospitalId } = req.query;

        if (!hospitalId) {
            return res.status(400).json({
                success: false,
                message: "ID Rumah Sakit wajib disertakan"
            });
        }

        // We check for details where qty_kotor > qty_bersih
        const query = `
      SELECT t.*, h.hospital_name,
        (
          SELECT COUNT(*) 
          FROM tr_linen_transaction_detail td
          WHERE td.transaction_id = t.id 
            AND td.qty_kotor > COALESCE(td.qty_bersih, 0) AND td.is_commercial = 0
        ) AS shortage_items_count,
        (
          SELECT COALESCE(SUM(
            td.qty_kotor - COALESCE(td.qty_bersih, 0)
          ), 0)
          FROM tr_linen_transaction_detail td
          WHERE td.transaction_id = t.id 
            AND td.qty_kotor > COALESCE(td.qty_bersih, 0) AND td.is_commercial = 0
        ) AS total_shortage_qty,
        DATE_FORMAT(dr.saved_at, '%Y-%m-%d %H:%i:%s') AS draft_saved_at,
        dr.saved_by_name AS draft_saved_by
      FROM tr_linen_transaction t
      INNER JOIN mst_hospital h ON t.hospital_id = h.id
      LEFT JOIN tr_kurang_kirim_draft dr ON dr.transaction_id = t.id
      WHERE t.hospital_id = ? AND t.status = 'SELESAI'
      HAVING shortage_items_count > 0
      ORDER BY t.pickup_date DESC, t.id DESC
    `;

        const [transactions] = await ikmPool.query(query, [hospitalId]);

        // Fetch employee name lookup
        const [employees] = await mainPool.query(
            `SELECT employee_id, full_name as employee_name FROM mst_employee`
        );
        const empMap = new Map(employees.map(emp => [emp.employee_id, emp.employee_name]));

        const formatted = transactions.map(tx => ({
            ...stripAdminKg(tx),
            user_pickup_name: toTitleCase(empMap.get(tx.user_pickup) || ''),
            user_delivery_name: tx.user_delivery ? toTitleCase(empMap.get(tx.user_delivery) || '') : null
        }));

        return res.status(200).json({
            success: true,
            data: formatted
        });
    } catch (error) {
        console.error("Error getting shortage transactions:", error);
        return res.status(500).json({
            success: false,
            message: "Gagal memuat daftar kurang kirim",
            error: error.message
        });
    }
};

/**
 * Get shortage details of a transaction
 */
export const getShortageTransactionDetails = async (req, res) => {
    try {
        const { id } = req.params;

        const [transactions] = await ikmPool.query(
            `SELECT t.*, h.hospital_name 
       FROM tr_linen_transaction t
       INNER JOIN mst_hospital h ON t.hospital_id = h.id
       WHERE t.id = ?`,
            [id]
        );

        if (transactions.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Transaksi tidak ditemukan"
            });
        }

        const [details] = await ikmPool.query(
            `SELECT td.*,
              l.linen_name, l.linen_code,
              hl.unit, hl.hospital_linen_name, hl.grammage,
              s.size_name, c.color_name, m.material_name,
              COALESCE((
                SELECT SUM(dd.qty_delivered) 
                FROM tr_kurang_kirim_delivery_detail dd
                INNER JOIN tr_kurang_kirim_delivery d ON dd.delivery_id = d.id
                WHERE d.transaction_id = td.transaction_id 
                  AND dd.hospital_linen_id = td.hospital_linen_id
                  AND COALESCE(dd.room_id, 0) = COALESCE(td.room_id, 0)
              ), 0) AS qty_delivered_so_far,
              r.room_name
       FROM tr_linen_transaction_detail td
       INNER JOIN mst_hospital_linen hl ON td.hospital_linen_id = hl.id
       INNER JOIN mst_linen l ON hl.linen_id = l.id
       LEFT JOIN mst_size s ON l.size_id = s.id
       LEFT JOIN mst_color c ON l.color_id = c.id
       LEFT JOIN mst_material m ON l.material_id = m.id
       LEFT JOIN mst_rooms_rs r ON td.room_id = r.id
       WHERE td.transaction_id = ?
         AND td.qty_kotor > COALESCE(td.qty_bersih, 0) AND td.is_commercial = 0
       ORDER BY l.linen_name ASC`,
            [id]
        );

        const transaction = stripAdminKg(transactions[0]);
        const [employees] = await mainPool.query(
            `SELECT employee_id, full_name as employee_name 
       FROM mst_employee 
       WHERE employee_id IN (?, ?)`,
            [transaction.user_pickup, transaction.user_delivery || 0]
        );
        const empMap = new Map(employees.map(emp => [emp.employee_id, emp.employee_name]));

        transaction.user_pickup_name = toTitleCase(empMap.get(transaction.user_pickup) || '');
        transaction.user_delivery_name = transaction.user_delivery ? toTitleCase(empMap.get(transaction.user_delivery) || '') : null;

        // Filter details that still have remaining shortage > 0
        const filteredDetails = details.map(item => {
            const remainingShortage = Math.max(0, item.qty_kotor - (item.qty_bersih || 0));
            const initialShortage = remainingShortage + item.qty_delivered_so_far;
            return {
                ...item,
                initial_shortage: initialShortage,
                remaining_shortage: remainingShortage
            };
        }).filter(item => item.remaining_shortage > 0);

        const [draftRows] = await ikmPool.query(
            `SELECT payload, saved_by_id, saved_by_name, DATE_FORMAT(saved_at, '%Y-%m-%d %H:%i:%s') AS saved_at
               FROM tr_kurang_kirim_draft WHERE transaction_id = ?`,
            [id]
        );
        const draft = draftRows.length
            ? { ...draftRows[0], payload: parseDraftPayload(draftRows[0].payload) }
            : null;

        return res.status(200).json({
            success: true,
            data: {
                transaction,
                details: filteredDetails,
                draft
            }
        });
    } catch (error) {
        console.error("Error getting shortage details:", error);
        return res.status(500).json({
            success: false,
            message: "Gagal memuat rincian kurang kirim",
            error: error.message
        });
    }
};

/**
 * Create delivery of shortage items (Surat Jalan Kurang Kirim)
 */
export const createShortageDelivery = async (req, res) => {
    const connection = await ikmPool.getConnection();
    let savedSigs = null;
    try {
        await connection.beginTransaction();

        const {
            transactionId,
            deliveryDate,
            vehicleNumber,
            recipientName,
            hospitalStaff,
            valetId,
            signatureValet,
            signatureHospital,
            details
        } = req.body;

        if (!transactionId || !deliveryDate || !recipientName || !hospitalStaff || !valetId || !signatureValet || !signatureHospital || !details || details.length === 0) {
            return res.status(400).json({
                success: false,
                message: "Data pengiriman tidak lengkap (termasuk tanda tangan digital dan petugas RS)"
            });
        }

        // Capture old state for audit logging
        const [oldHeaderRows] = await connection.query(
            `SELECT * FROM tr_linen_transaction WHERE id = ?`,
            [transactionId]
        );
        const oldHeader = oldHeaderRows[0];
        const [oldDetails] = await connection.query(
            `SELECT * FROM tr_linen_transaction_detail WHERE transaction_id = ?`,
            [transactionId]
        );
        const oldSnapshot = {
            transaction: stripAdminKg(oldHeader),
            details: oldDetails
        };

        // Generate Surat Jalan number: SJKK/ddmmyy/0001
        const d = new Date(deliveryDate);
        const yyyy = d.getFullYear();
        const yy = String(yyyy).slice(-2);
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const ddmmyy = `${dd}${mm}${yy}`;

        const [countResult] = await connection.query(
            `SELECT COUNT(*) as cnt FROM tr_kurang_kirim_delivery
       WHERE DATE(delivery_date) = DATE(?)`,
            [deliveryDate]
        );
        const nextSeq = (countResult?.[0]?.cnt || 0) + 1;
        const sjNumber = `SJKK/${ddmmyy}/${String(nextSeq).padStart(4, '0')}`;

        // Insert into tr_kurang_kirim_delivery
        const [result] = await connection.query(
            `INSERT INTO tr_kurang_kirim_delivery 
       (transaction_id, surat_jalan_number, delivery_date, vehicle_number, recipient_name, hospital_staff, valet_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [transactionId, sjNumber, deliveryDate, vehicleNumber || null, recipientName, toTitleCase(hospitalStaff), valetId]
        );

        const deliveryId = result.insertId;

        const signatureValetPath = saveBase64Image(signatureValet, 'kk_valet', deliveryId);
        const signatureHospitalPath = saveBase64Image(signatureHospital, 'kk_hospital', deliveryId);
        savedSigs = { signature_valet: signatureValetPath, signature_hospital: signatureHospitalPath };

        await connection.query(
            `UPDATE tr_kurang_kirim_delivery
       SET signature_valet = ?, signature_hospital = ?
       WHERE id = ?`,
            [signatureValetPath, signatureHospitalPath, deliveryId]
        );

        // Save details
        for (const item of details) {
            if (!item.qtyDelivered || parseInt(item.qtyDelivered) <= 0) continue;

            // Get grammage
            const [hlRows] = await connection.query(
                `SELECT grammage FROM mst_hospital_linen WHERE id = ?`,
                [item.hospitalLinenId]
            );
            const grammage = hlRows?.[0]?.grammage || 0;
            const totalWeight = parseFloat(grammage) * parseInt(item.qtyDelivered);

            await connection.query(
                `INSERT INTO tr_kurang_kirim_delivery_detail
          (delivery_id, hospital_linen_id, room_id, qty_delivered, grammage, total_weight, notes)
          VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [
                    deliveryId,
                    item.hospitalLinenId,
                    item.roomId || null,
                    parseInt(item.qtyDelivered),
                    grammage,
                    totalWeight,
                    item.notes || null
                ]
            );

            // Update tr_linen_transaction_detail to add the delivered quantity to qty_bersih
            await connection.query(
                `UPDATE tr_linen_transaction_detail
                 SET qty_bersih = COALESCE(qty_bersih, 0) + ?
                 WHERE transaction_id = ? 
                   AND hospital_linen_id = ? 
                   AND COALESCE(room_id, 0) = COALESCE(?, 0)`,
                [
                    parseInt(item.qtyDelivered),
                    transactionId,
                    item.hospitalLinenId,
                    item.roomId || null
                ]
            );
        }

        // Capture new state for audit logging
        const [newHeaderRows] = await connection.query(
            `SELECT * FROM tr_linen_transaction WHERE id = ?`,
            [transactionId]
        );
        const newHeader = newHeaderRows[0];
        const [newDetails] = await connection.query(
            `SELECT * FROM tr_linen_transaction_detail WHERE transaction_id = ?`,
            [transactionId]
        );
        const newSnapshot = {
            transaction: stripAdminKg(newHeader),
            details: newDetails
        };

        // User details from token middleware (req.user)
        const userId = req.user?.id || null;
        const username = req.user?.username || 'system';
        const fullName = req.user?.fullName || null;
        const role = req.user?.role || null;

        await connection.query(
            `INSERT INTO tr_linen_transaction_audit 
             (transaction_id, action, user_id, username, full_name, role, old_values, new_values)
             VALUES (?, 'KURANG_KIRIM', ?, ?, ?, ?, ?, ?)`,
            [
                transactionId,
                userId,
                username,
                fullName,
                role,
                JSON.stringify(oldSnapshot),
                JSON.stringify(newSnapshot)
            ]
        );

        // Draft formulir ini sudah tidak diperlukan setelah Surat Jalan terbit
        await connection.query(`DELETE FROM tr_kurang_kirim_draft WHERE transaction_id = ?`, [transactionId]);

        await connection.commit();

        const hospitalId = oldHeader.hospital_id;

        // Emit real-time socket.io event
        const io = req.app.get('io');
        if (io) {
            io.to(`hospital_${hospitalId}`).emit('data_changed', {
                type: 'SHORTAGE_DELIVERY',
                message: 'Surat Jalan Kurang Kirim baru telah diterbitkan'
            });
        }

        return res.status(200).json({
            success: true,
            message: "Surat Jalan Kurang Kirim berhasil diterbitkan",
            data: {
                deliveryId,
                suratJalanNumber: sjNumber
            }
        });
    } catch (error) {
        await connection.rollback();
        cleanupSignatures(savedSigs, null);
        console.error("Error creating shortage delivery:", error);
        return res.status(500).json({
            success: false,
            message: "Gagal menerbitkan Surat Jalan Kurang Kirim",
            error: error.message
        });
    } finally {
        connection.release();
    }
};

/**
 * Simpan draft pengiriman kurang kirim (tanpa TTD). Upsert satu draft per formulir.
 */
export const saveShortageDraft = async (req, res) => {
    try {
        const { id } = req.params;
        const { valetId, valetName, vehicleNumber, hospitalStaff, items } = req.body || {};

        const [txRows] = await ikmPool.query(
            `SELECT id, status FROM tr_linen_transaction WHERE id = ?`, [id]
        );
        if (!txRows.length) {
            return res.status(404).json({ success: false, message: "Transaksi tidak ditemukan" });
        }
        if (txRows[0].status !== 'SELESAI') {
            return res.status(400).json({ success: false, message: "Draft kurang kirim hanya untuk formulir yang sudah selesai" });
        }

        const cleanItems = (Array.isArray(items) ? items : [])
            .map(it => ({
                hospitalLinenId: parseInt(it.hospitalLinenId) || null,
                roomId: it.roomId ? parseInt(it.roomId) : null,
                qtyDelivered: Math.max(0, parseInt(it.qtyDelivered) || 0),
                notes: (it.notes || '').toString().slice(0, 500)
            }))
            .filter(it => it.hospitalLinenId && (it.qtyDelivered > 0 || it.notes.trim() !== ''));

        const payload = {
            valetId: valetId ? parseInt(valetId) : null,
            valetName: valetName || null,
            vehicleNumber: vehicleNumber || '',
            hospitalStaff: hospitalStaff || '',
            items: cleanItems
        };

        const savedById = req.user?.id || null;
        const savedByName = req.user?.fullName || req.user?.username || null;
        const savedAt = nowWIB();

        await ikmPool.query(
            `INSERT INTO tr_kurang_kirim_draft (transaction_id, payload, saved_by_id, saved_by_name, saved_at)
             VALUES (?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE payload = VALUES(payload), saved_by_id = VALUES(saved_by_id),
               saved_by_name = VALUES(saved_by_name), saved_at = VALUES(saved_at)`,
            [id, JSON.stringify(payload), savedById, savedByName, savedAt]
        );

        return res.status(200).json({
            success: true,
            message: "Draft kurang kirim tersimpan",
            data: { saved_at: savedAt, saved_by_name: savedByName }
        });
    } catch (error) {
        console.error("Error saving shortage draft:", error);
        return res.status(500).json({
            success: false,
            message: "Gagal menyimpan draft kurang kirim",
            error: error.message
        });
    }
};

/**
 * Hapus draft pengiriman kurang kirim
 */
export const deleteShortageDraft = async (req, res) => {
    try {
        const { id } = req.params;
        await ikmPool.query(`DELETE FROM tr_kurang_kirim_draft WHERE transaction_id = ?`, [id]);
        return res.status(200).json({ success: true, message: "Draft dihapus" });
    } catch (error) {
        console.error("Error deleting shortage draft:", error);
        return res.status(500).json({
            success: false,
            message: "Gagal menghapus draft",
            error: error.message
        });
    }
};

/**
 * Get all shortage deliveries for a hospital
 */
export const getShortageDeliveries = async (req, res) => {
    try {
        const { hospitalId } = req.query;

        if (!hospitalId) {
            return res.status(400).json({
                success: false,
                message: "ID Rumah Sakit wajib disertakan"
            });
        }

        const query = `
      SELECT d.*, t.form_number as original_form_number, t.pickup_date as original_pickup_date,
             t.total_kg_valet, t.is_express, h.kg_agreement,
             CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total, h.hospital_name,
        (SELECT SUM(dd.qty_delivered) FROM tr_kurang_kirim_delivery_detail dd WHERE dd.delivery_id = d.id) as total_qty_delivered
      FROM tr_kurang_kirim_delivery d
      INNER JOIN tr_linen_transaction t ON d.transaction_id = t.id
      INNER JOIN mst_hospital h ON t.hospital_id = h.id
      WHERE t.hospital_id = ?
      ORDER BY d.delivery_date DESC, d.id DESC
    `;

        const [deliveries] = await ikmPool.query(query, [hospitalId]);

        const [employees] = await mainPool.query(
            `SELECT employee_id, full_name as employee_name FROM mst_employee`
        );
        const empMap = new Map(employees.map(emp => [emp.employee_id, emp.employee_name]));

        const formatted = deliveries.map(d => ({
            ...d,
            valet_name: toTitleCase(empMap.get(d.valet_id) || ''),
            signature_valet: getSignatureUrl(d.signature_valet),
            signature_hospital: getSignatureUrl(d.signature_hospital)
        }));

        return res.status(200).json({
            success: true,
            data: formatted
        });
    } catch (error) {
        console.error("Error getting shortage deliveries:", error);
        return res.status(500).json({
            success: false,
            message: "Gagal memuat riwayat Surat Jalan Kurang Kirim",
            error: error.message
        });
    }
};

/**
 * Get details of a single shortage delivery (Surat Jalan)
 */
export const getShortageDeliveryDetail = async (req, res) => {
    try {
        const { id } = req.params;

        const queryHeader = `
      SELECT d.*, t.form_number as original_form_number, t.pickup_date as original_pickup_date,
             t.total_kg_valet, t.is_express, h.kg_agreement,
             CASE WHEN t.total_kg_valet IS NULL THEN NULL ELSE GREATEST(t.total_kg_valet, COALESCE(h.kg_agreement, 0)) END AS kg_total,
             h.hospital_name, h.address as hospital_address
      FROM tr_kurang_kirim_delivery d
      INNER JOIN tr_linen_transaction t ON d.transaction_id = t.id
      INNER JOIN mst_hospital h ON t.hospital_id = h.id
      WHERE d.id = ?
    `;

        const [headers] = await ikmPool.query(queryHeader, [id]);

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
        console.error("Error getting shortage delivery details:", error);
        return res.status(500).json({
            success: false,
            message: "Gagal memuat rincian Surat Jalan",
            error: error.message
        });
    }
};
