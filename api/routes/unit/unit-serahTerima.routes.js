import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { ikmPool } from '../../db/pool.js';
import { signRoom } from '../../controllers/ikm/roomSign.controller.js';
import { requireUnit } from '../../controllers/unit/unit-complaint.controller.js';
import {
  getUnitTransactions,
  getUnitTransactionDetail,
  getUnitShortageDeliveryDetail,
  getUnitRekapCuci,
  getUnitRekapSewa
} from '../../controllers/unit/unit-serahTerima.controller.js';

const router = express.Router();

// Guard dibatasi ke prefix serah-terima agar tidak memengaruhi route lain di /api/unit
router.use('/serah-terima', authenticateToken, requireUnit);

// GET /api/unit/serah-terima/transactions - riwayat serah terima linen unit yang sedang login
router.get('/serah-terima/transactions', getUnitTransactions);
// GET /api/unit/serah-terima/transactions/:id
router.get('/serah-terima/transactions/:id', getUnitTransactionDetail);
// GET /api/unit/serah-terima/kurang-kirim/delivery/:id
router.get('/serah-terima/kurang-kirim/delivery/:id', getUnitShortageDeliveryDetail);
// GET /api/unit/serah-terima/rekap/cuci & /rekap/sewa - Unduh Rekap (khusus ruangan unit)
router.get('/serah-terima/rekap/cuci', getUnitRekapCuci);
router.get('/serah-terima/rekap/sewa', getUnitRekapSewa);

// TTD per unit dari akun unit (hanya TTD perawat):
// formulir wajib milik RS akun ini, ruangan wajib ruangan perawat (akun bersama: semua ruangan RS),
// nama perawat dikunci ke akun perawat yang login. Unit hanya TTD perawat; TTD valet dari formulir Valet.
const guardUnitSign = async (req, res, next) => {
  try {
    const [[tx]] = await ikmPool.query('SELECT hospital_id FROM tr_linen_transaction WHERE id = ?', [req.params.id]);
    if (!tx) return res.status(404).json({ success: false, message: 'Formulir tidak ditemukan' });
    if (Number(tx.hospital_id) !== Number(req.user.id)) return res.status(403).json({ success: false, message: 'Formulir ini bukan milik RS Anda' });
    const [[room]] = await ikmPool.query('SELECT id FROM mst_rooms_rs WHERE id = ? AND hospital_id = ?', [req.params.roomId, tx.hospital_id]);
    if (!room) return res.status(404).json({ success: false, message: 'Ruangan tidak ditemukan' });
    if (req.user.userUnitId && !(req.user.roomIds || []).map(Number).includes(Number(req.params.roomId))) {
      return res.status(403).json({ success: false, message: 'Ruangan ini bukan unit Anda' });
    }
    if (req.user.nurseName) req.body.nurseName = req.user.nurseName;
    next();
  } catch (err) { next(err); }
};
router.put('/serah-terima/transactions/:id/rooms/:roomId/sign', guardUnitSign, signRoom);

export default router;
