import { Router } from 'express';
import { listMatches } from '../services/matchService.js';

const router = Router();

router.get('/', async (_req, res) => {
  const matches = await listMatches();
  res.status(200).json({ matches });
});

export default router;
