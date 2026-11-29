import { Router } from 'express';
import { searchStock } from '../services/stock-library.js';

const router = Router();

router.get('/search', (req, res, next) => {
  searchStock(req.query).then(result => {
    // Download links stay on the server; the client imports by ID.
    res.json({ ...result, items: result.items.map(({ download, ...item }) => item) });
  }).catch(err => err.expose ? res.status(err.status).json({ error: err.message }) : next(err));
});

export default router;
