import express from 'express';
import { ikmPool } from '../../db/pool.js';
import { authenticateToken } from '../../middleware/auth.js';
import {
  getTransactions,
  getTransactionDetail,
  createTransaction,
  updateTransactionDelivery,
  getIkmEmployees,
  getDayForms
} from '../../controllers/ikm/serahTerima.controller.js';
import { signRoom, unsignRoom, getRoomNurses } from '../../controllers/ikm/roomSign.controller.js';
import { getDashboardData } from '../../controllers/ikm/dashboard.controller.js';
import {
  getKomersilTransactions,
  getKomersilTransactionDetail,
  createKomersilTransaction,
  updateKomersilTransactionDelivery,
  getHospitalLinenKomersil,
  getIkmEmployees as getIkmEmployeesKomersil
} from '../../controllers/ikm/SerahTerimaKomersil.controller.js';

/**
 * Formulir serah terima yang diisi Tim Linen RS (akun RS / user RS role 'rs').
 * Alurnya sama persis dengan Valet IKM (controller IKM dipakai ulang), dengan pengaman:
 *  - hanya role 'rs';
 *  - RS selalu dikunci ke RS milik akun (hospitalId dari token, bukan dari isian);
 *  - formulir yang diakses lewat :id wajib milik RS ini;
 *  - identitas pelaku untuk log diganti ke nama Tim Linen RS (bukan nama RS / id RS).
 * Dipasang di /api/rs/form (server.js), jadi pengaman di bawah hanya berlaku untuk rute formulir ini.
 */
const router = express.Router();
router.use(authenticateToken);

router.use((req, res, next) => {
  if (req.user?.role !== 'rs') {
    return res.status(403).json({ success: false, message: 'Hanya Tim Linen RS yang bisa mengisi formulir.' });
  }
  const hospitalDbId = Number(req.user.id);
  const personName = req.user.nurseName || req.user.fullName || req.user.username;
  req.rsHospitalDbId = hospitalDbId;
  // id = akun mst_users_rs (null untuk akun RS utama) supaya log tidak tercatat sebagai id RS;
  // fullName tampil di riwayat formulir sebagai "<nama> (Tim Linen RS)".
  req.user = {
    ...req.user,
    id: req.user.userUnitId || null,
    fullName: `${personName} (Tim Linen RS)`,
    actorLabel: `Tim Linen RS ${personName}`,
  };
  req.query.hospitalId = String(hospitalDbId);
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body) && ['POST', 'PUT'].includes(req.method)) {
    req.body.hospitalId = hospitalDbId;
  }
  next();
});

const ownTx = (table) => async (req, res, next) => {
  try {
    const [[row]] = await ikmPool.query(`SELECT hospital_id FROM ${table} WHERE id = ?`, [req.params.id]);
    if (!row) return res.status(404).json({ success: false, message: 'Formulir tidak ditemukan' });
    if (Number(row.hospital_id) !== req.rsHospitalDbId) {
      return res.status(403).json({ success: false, message: 'Formulir ini bukan milik RS Anda' });
    }
    next();
  } catch (err) {
    next(err);
  }
};
// Simpan ke formulir yang sudah ada (body.id) juga wajib milik RS ini
const ownBodyTx = (table) => (req, res, next) => {
  if (!req.body?.id) return next();
  req.params.id = req.body.id;
  return ownTx(table)(req, res, next);
};
const LINEN = 'tr_linen_transaction';
const KOMERSIL = 'tr_komersil_linen_transaction';

// Data pendukung formulir
router.get('/dashboard-data', getDashboardData);
router.get('/employees', getIkmEmployees);
router.get('/room-nurses', getRoomNurses);
router.get('/hospital-linen-komersil', getHospitalLinenKomersil);
router.get('/employees-komersil', getIkmEmployeesKomersil);

// Linen
router.get('/transactions', getTransactions);
router.get('/transactions-day', getDayForms);
router.get('/transactions/:id', ownTx(LINEN), getTransactionDetail);
router.post('/transactions', ownBodyTx(LINEN), createTransaction);
router.put('/transactions/:id', ownTx(LINEN), updateTransactionDelivery);
router.put('/transactions/:id/rooms/:roomId/sign', ownTx(LINEN), signRoom);
router.delete('/transactions/:id/rooms/:roomId/sign', ownTx(LINEN), unsignRoom);

// Komersil (formulir anak dibuat otomatis dari induk; di sini hanya dilanjutkan/diselesaikan)
router.get('/transactions-komersil', getKomersilTransactions);
router.get('/transactions-komersil/:id', ownTx(KOMERSIL), getKomersilTransactionDetail);
router.post('/transactions-komersil', ownBodyTx(KOMERSIL), createKomersilTransaction);
router.put('/transactions-komersil/:id', ownTx(KOMERSIL), updateKomersilTransactionDelivery);

export default router;
