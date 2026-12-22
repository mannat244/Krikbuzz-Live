import { AppError } from '../utils/errors.js';

/**
 * Format Zod v4 validation issues into a compact array.
 * @param {import('zod').ZodError} zodError
 */
function formatZodIssues(zodError) {
  return zodError.issues.map((issue) => ({
    path: issue.path.join('.'),
    message: issue.message,
  }));
}

/**
 * Create an Express middleware that validates req.body with a Zod schema.
 * @param {import('zod').ZodType} schema
 */
export function validateBody(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      const details = formatZodIssues(result.error);
      const firstMessage = details[0]?.message || 'Invalid request body';
      throw new AppError(firstMessage, 400, 'VALIDATION_ERROR', details);
    }
    req.body = result.data;
    next();
  };
}

/**
 * Create an Express middleware that validates req.query with a Zod schema.
 * Attaches parsed query to req.validatedQuery without mutating read-only req.query.
 * @param {import('zod').ZodType} schema
 */
export function validateQuery(schema) {
  return (req, _res, next) => {
    const result = schema.safeParse(req.query);
    if (!result.success) {
      const details = formatZodIssues(result.error);
      const firstMessage = details[0]?.message || 'Invalid query parameters';
      throw new AppError(firstMessage, 400, 'VALIDATION_ERROR', details);
    }
    req.validatedQuery = result.data;
    next();
  };
}
