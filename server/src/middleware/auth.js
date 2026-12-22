import { findPublicUserById, verifyToken } from '../services/authService.js';
import { AppError } from '../utils/errors.js';

/**
 * Authenticate requests using Authorization: Bearer <token>.
 * Always fetches the authoritative user record from PostgreSQL.
 */
export async function requireAuth(req, _res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string' || !authHeader.startsWith('Bearer ')) {
    throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
  }

  let payload;
  try {
    payload = verifyToken(token);
  } catch {
    throw new AppError('Invalid or expired authentication token', 401, 'INVALID_TOKEN');
  }

  if (!payload?.sub || typeof payload.sub !== 'string') {
    throw new AppError('Invalid authentication token payload', 401, 'INVALID_TOKEN');
  }

  const user = await findPublicUserById(payload.sub);
  if (!user) {
    throw new AppError('User account no longer exists', 401, 'USER_NOT_FOUND');
  }

  req.user = user;
  next();
}

/**
 * Enforce that the authenticated user has the "admin" role.
 */
export function requireAdmin(req, _res, next) {
  if (!req.user) {
    throw new AppError('Authentication required', 401, 'UNAUTHORIZED');
  }
  if (req.user.role !== 'admin') {
    throw new AppError('Admin access required', 403, 'FORBIDDEN');
  }
  next();
}
