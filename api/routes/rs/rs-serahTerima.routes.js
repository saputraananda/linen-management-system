import express from 'express';
import {
  getTransactions,
  getTransactionDetail,
  getShortageDeliveryDetail,
  updateTransactionDetail,
  deleteTransactionDetail
} from '../../controllers/rs/rs-serahTerima.controller.js';
import { getRsRekapCuci, getRsRekapSewa } from '../../controllers/unit/unit-serahTerima.controller.js';
import { authenticateToken } from '../../middleware/auth.js';

const router = express.Router();

// Apply auth middleware to protect all RS serah terima routes
router.use(authenticateToken);

// GET /api/rs/transactions - List all transactions for this hospital
router.get('/transactions', getTransactions);

// GET /api/rs/serah-terima/rekap/cuci & /rekap/sewa - Unduh Rekap Tim Linen RS (seluruh ruangan RS ini)
const requireRs = (req, res, next) => (req.user.role === 'rs' ? next() : res.status(403).json({ success: false, message: 'Akses ditolak' }));
router.get('/serah-terima/rekap/cuci', requireRs, getRsRekapCuci);
router.get('/serah-terima/rekap/sewa', requireRs, getRsRekapSewa);

// GET /api/rs/transactions/:id - Get detail of a specific transaction
router.get('/transactions/:id', getTransactionDetail);

// GET /api/rs/kurang-kirim-linen/delivery/:id - Get detail of a specific waybill
router.get('/kurang-kirim-linen/delivery/:id', getShortageDeliveryDetail);

// PUT /api/rs/transactions/:id/detail/:detailId - Update detail item
router.put('/transactions/:id/detail/:detailId', updateTransactionDetail);

// DELETE /api/rs/transactions/:id/detail/:detailId - Delete detail item
router.delete('/transactions/:id/detail/:detailId', deleteTransactionDetail);

export default router;
