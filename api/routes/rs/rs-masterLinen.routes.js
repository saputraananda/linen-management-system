import express from 'express';
import { authenticateToken } from '../../middleware/auth.js';
import { listMasterLinen, getLinenRooms, getOptions, listRequests, createRequest, cancelRequest } from '../../controllers/rs/rs-masterLinen.controller.js';

const router = express.Router();
router.use('/master-linen', authenticateToken, (req, res, next) => (req.user.role === 'rs' ? next() : res.status(403).json({ success: false, message: 'Akses ditolak' })));

router.get('/master-linen', listMasterLinen);
router.get('/master-linen/options', getOptions);
router.get('/master-linen/requests', listRequests);
router.get('/master-linen/:id/rooms', getLinenRooms);
router.post('/master-linen/requests', createRequest);
router.post('/master-linen/requests/:id/cancel', cancelRequest);

export default router;
