import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..', '..');
const repoRoot = path.resolve(serverRoot, '..');

// Load server/.env first, falling back to repository root .env without overriding already-set variables.
const serverEnvPath = path.join(serverRoot, '.env');
const rootEnvPath = path.join(repoRoot, '.env');

if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath });
}
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z
    .string({ error: 'DATABASE_URL is required and must be a PostgreSQL connection string' })
    .min(1, { error: 'DATABASE_URL cannot be empty' }),
  REDIS_URL: z.string().optional().default(''),
  SIMULATOR_ENABLED: z.string().optional().default('true'),
  SIMULATOR_INTERVAL_MS: z.coerce.number().int().min(250).max(3000).default(2500),
  WS_HEARTBEAT_MS: z.coerce.number().int().min(1000).max(120000).default(30000),
  JWT_SECRET: z
    .string({ error: 'JWT_SECRET is required' })
    .min(16, { error: 'JWT_SECRET must be at least 16 characters long' }),
  JWT_EXPIRES_IN: z.string().min(1).default('7d'),
  CORS_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  ADMIN_EMAIL: z.string().email().optional().or(z.literal('')),
  ADMIN_PASSWORD: z.string().optional().or(z.literal('')),
  ADMIN_NAME: z.string().optional().or(z.literal('')),
  SEED_DEMO_FAN_EMAIL: z.string().email().optional().or(z.literal('')),
  SEED_DEMO_FAN_PASSWORD: z.string().optional().or(z.literal('')),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  const details = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
    .join('\n');
  console.error(`Environment validation failed:\n${details}`);
  process.exit(1);
}

const data = parsed.data;

export const env = {
  ...data,
  REDIS_URL: data.REDIS_URL.trim(),
  SIMULATOR_ENABLED: data.SIMULATOR_ENABLED.toLowerCase() === 'true',
  CORS_ORIGINS: data.CORS_ORIGIN.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};
