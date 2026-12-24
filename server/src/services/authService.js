import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { prisma } from '../config/prisma.js';
import { AppError } from '../utils/errors.js';

const BCRYPT_ROUNDS = 10;

const PUBLIC_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  role: true,
};

/**
 * Normalize email for consistent lookups and uniqueness.
 * @param {string} email
 * @returns {string}
 */
export function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

/**
 * Sign a JWT for an authenticated user.
 * @param {{ id: string, role: string, email: string }} user
 * @returns {string}
 */
export function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
}

/**
 * Verify and decode a JWT.
 * @param {string} token
 * @returns {{ sub: string, role: string, email: string }}
 */
export function verifyToken(token) {
  return jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] });
}

/**
 * Register a new fan account. Always forces role to "fan".
 * @param {{ email: string, password: string, name: string }} input
 * @returns {Promise<{ token: string, user: { id: string, email: string, name: string, role: string } }>}
 */
export async function signup({ email, password, name }) {
  const normalizedEmail = normalizeEmail(email);

  const existing = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });
  if (existing) {
    throw new AppError('An account with this email already exists', 409, 'EMAIL_EXISTS');
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await prisma.user.create({
    data: {
      email: normalizedEmail,
      name: name.trim(),
      passwordHash,
      role: 'fan',
    },
    select: PUBLIC_USER_SELECT,
  });

  const token = signToken(user);
  return { token, user };
}

/**
 * Authenticate an existing user by email and password.
 * Uses a generic error message to prevent account enumeration.
 * @param {{ email: string, password: string }} input
 * @returns {Promise<{ token: string, user: { id: string, email: string, name: string, role: string } }>}
 */
export async function login({ email, password }) {
  const normalizedEmail = normalizeEmail(email);

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      ...PUBLIC_USER_SELECT,
      passwordHash: true,
    },
  });

  if (!user) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const passwordValid = await bcrypt.compare(password, user.passwordHash);
  if (!passwordValid) {
    throw new AppError('Invalid email or password', 401, 'INVALID_CREDENTIALS');
  }

  const publicUser = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
  const token = signToken(publicUser);
  return { token, user: publicUser };
}

/**
 * Fetch the public user projection by id.
 * @param {string} userId
 * @returns {Promise<{ id: string, email: string, name: string, role: string } | null>}
 */
export async function findPublicUserById(userId) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: PUBLIC_USER_SELECT,
  });
}
