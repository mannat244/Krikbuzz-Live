import { PrismaClient } from '@prisma/client';

/**
 * Shared PrismaClient singleton for the server process.
 */
export const prisma = new PrismaClient({
  log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
});

/**
 * Gracefully close the database connection pool.
 */
export async function disconnectPrisma() {
  await prisma.$disconnect();
}
