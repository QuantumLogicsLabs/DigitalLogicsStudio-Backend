const router = require('express').Router();
const {protect,requireRole} = require('../middleware/authMiddleware');
const {listUsers,listAudit,changeRole} = require('../controllers/adminController');
router.use(protect,requireRole('admin'));
router.get('/users',listUsers);
router.get('/audit',listAudit);
router.patch('/users/:id/role',changeRole);
module.exports = router;
