import { ikmPool } from '../db/pool.js';

// ───────────────────────── Request Master Linen dari RS ─────────────────────────
// RS mengajukan (tambah / ubah / nonaktif / aktif), admin Alora SuperApp menyetujui atau menolak.
// Request sengaja terpisah dari mst_hospital_linen: yang belum disetujui tidak mungkin ikut ke
// formulir, stok, atau tagihan. DDL ini sama dengan backend/controllers/IKM/linenRequestController.js di SuperApp.
export const LINEN_REQUEST_DDL = `
  CREATE TABLE IF NOT EXISTS tr_hospital_linen_request (
    id bigint unsigned NOT NULL AUTO_INCREMENT,
    hospital_id bigint unsigned NOT NULL,
    hospital_linen_id bigint unsigned NULL COMMENT 'NULL untuk ADD sampai disetujui',
    request_type enum('ADD','EDIT','DEACTIVATE','ACTIVATE') NOT NULL,
    ownership_type enum('MILIK_RS','SEWA') NOT NULL,
    linen_id bigint unsigned NULL COMMENT 'master linen bila RS memilih dari daftar',
    linen_name varchar(150) NOT NULL,
    unit_id int unsigned NULL,
    is_commercial tinyint(1) NOT NULL DEFAULT 0,
    grammage decimal(12,4) NULL COMMENT 'gramasi (g) yang diminta RS',
    rooms_json json NULL COMMENT '[{room_id, room_name, qty}] stok yang diminta',
    before_json json NULL COMMENT 'data linen sebelum perubahan',
    approved_json json NULL COMMENT 'data yang benar-benar diterapkan admin',
    notes varchar(500) NULL,
    status enum('PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
    reject_reason varchar(500) NULL,
    requested_by_id varchar(64) NULL,
    requested_by_name varchar(150) NOT NULL,
    created_at datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
    processed_by_id varchar(64) NULL,
    processed_by_name varchar(150) NULL,
    processed_at datetime NULL,
    PRIMARY KEY (id),
    KEY idx_hlr_hospital_status (hospital_id, status),
    KEY idx_hlr_linen (hospital_linen_id)
  )`;

// Dibuat otomatis saat server start (idempotent)
export const linenRequestSchemaReady = (async () => {
  try {
    await ikmPool.query(LINEN_REQUEST_DDL);
    const [cols] = await ikmPool.query("SHOW COLUMNS FROM tr_hospital_linen_request LIKE 'grammage'");
    if (!cols.length) {
      await ikmPool.query("ALTER TABLE tr_hospital_linen_request ADD COLUMN grammage decimal(12,4) NULL COMMENT 'gramasi (g) yang diminta RS' AFTER is_commercial")
        .catch((e) => { if (e.code !== "ER_DUP_FIELDNAME") throw e; });
    }
  } catch (e) {
    console.error('ensureLinenRequestSchema:', e.message);
  }
})();
