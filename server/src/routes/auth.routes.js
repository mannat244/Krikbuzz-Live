import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { login, signup } from '../services/authService.js';

const router = Router();

const signupSchema = z.object({
  email: z.string({ error: 'Email is required' }).trim().email({ error: 'Please provide a valid email address' }),
  password: z
    .string({ error: 'Password is required' })
    .min(6, { error: 'Password must be at least 6 characters' })
    .max(128, { error: 'Password must be at most 128 characters' }),
  name: z
    .string({ error: 'Name is required' })
    .trim()
    .min(2, { error: 'Name must be at least 2 characters' })
    .max(80, { error: 'Name must be at most 80 characters' }),
});

const loginSchema = z.object({
  email: z.string({ error: 'Email is required' }).trim().email({ error: 'Please provide a valid email address' }),
  password: z.string({ error: 'Password is required' }).min(1, { error: 'Password is required' }),
});

router.post('/signup', validateBody(signupSchema), async (req, res) => {
  // Explicitly pass only validated fields; any client-sent role is ignored.
  const result = await signup({
    email: req.body.email,
    password: req.body.password,
    name: req.body.name,
  });
  res.status(201).json(result);
});

router.post('/login', validateBody(loginSchema), async (req, res) => {
  const result = await login({
    email: req.body.email,
    password: req.body.password,
  });
  res.status(200).json(result);
});

router.get('/me', requireAuth, (req, res) => {
  res.status(200).json({ user: req.user });
});

export default router;
