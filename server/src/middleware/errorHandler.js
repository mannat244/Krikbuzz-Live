import { ZodError } from 'zod';
import { AppError } from '../utils/errors.js';

/**
 * Plain 404 handler mounted after all routes (Express 5 safe — no bare "*" wildcard).
 */
export function notFoundHandler(req, res) {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.originalUrl}`,
    code: 'NOT_FOUND',
  });
}

/**
 * Centralized JSON error handler.
 */
export function errorHandler(err, _req, res, _next) {
  let statusCode = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'Internal server error';
  let details = undefined;

  if (err instanceof AppError) {
    statusCode = err.statusCode;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err instanceof ZodError) {
    statusCode = 400;
    code = 'VALIDATION_ERROR';
    details = err.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    message = details[0]?.message || 'Validation failed';
  } else if (err?.code === 'P2002') {
    statusCode = 409;
    code = 'CONFLICT';
    message = 'A record with the provided unique value already exists';
  } else if (err?.code === 'P2025') {
    statusCode = 404;
    code = 'NOT_FOUND';
    message = 'Requested record was not found';
  } else if (err?.name === 'JsonWebTokenError' || err?.name === 'TokenExpiredError') {
    statusCode = 401;
    code = 'INVALID_TOKEN';
    message = 'Invalid or expired authentication token';
  } else if (err?.type === 'entity.too.large' || err?.status === 413) {
    statusCode = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'Request body exceeds the 16kb limit';
  } else if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    statusCode = 400;
    code = 'INVALID_JSON';
    message = 'Malformed JSON request body';
  }

  const isProd = process.env.NODE_ENV === 'production';
  if (statusCode >= 500 && !isProd) {
    console.error(err);
  }

  const payload = { error: message, code };
  if (details !== undefined) {
    payload.details = details;
  }
  if (!isProd && statusCode >= 500 && err?.stack) {
    payload.stack = err.stack;
  }

  res.status(statusCode).json(payload);
}
