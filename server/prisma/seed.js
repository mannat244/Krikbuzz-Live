import bcrypt from 'bcryptjs';
import { env } from '../src/config/env.js';
import { prisma, disconnectPrisma } from '../src/config/prisma.js';

const BCRYPT_ROUNDS = 10;

function normalizeEmail(email) {
  return email.trim().toLowerCase();
}

async function seed() {
  // 1. Upsert the demo match without wiping existing balls on re-seed.
  const match = await prisma.match.upsert({
    where: { id: 'demo' },
    update: {},
    create: {
      id: 'demo',
      title: 'India XI vs Australia XI',
      teamA: 'IND',
      teamB: 'AUS',
      teamAFull: 'India XI',
      teamBFull: 'Australia XI',
      venue: 'Wankhede Stadium, Mumbai',
      format: 'T20',
      oversPerInnings: 20,
      status: 'live',
      currentInnings: 1,
      battingTeam: 'IND',
      bowlingTeam: 'AUS',
      lastSeq: 0,
      cycleNumber: 1,
    },
  });
  console.log(`Seeded match: ${match.id} (${match.title})`);

  // 2. Upsert the initial admin user.
  let adminEmail = env.ADMIN_EMAIL ? normalizeEmail(env.ADMIN_EMAIL) : '';
  let adminPassword = env.ADMIN_PASSWORD || '';
  const adminName = (env.ADMIN_NAME || 'Krikbuzz Admin').trim();

  if (!adminEmail || !adminPassword) {
    if (env.NODE_ENV === 'production') {
      throw new Error('ADMIN_EMAIL and ADMIN_PASSWORD must be set in production.');
    }
    console.warn(
      'Warning: ADMIN_EMAIL or ADMIN_PASSWORD not set. Using local development fallback admin credentials.'
    );
    adminEmail = adminEmail || 'admin@krikbuzz.local';
    adminPassword = adminPassword || 'admin123456';
  }

  const adminPasswordHash = await bcrypt.hash(adminPassword, BCRYPT_ROUNDS);
  const adminUser = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {
      name: adminName,
      role: 'admin',
      passwordHash: adminPasswordHash,
    },
    create: {
      email: adminEmail,
      name: adminName,
      passwordHash: adminPasswordHash,
      role: 'admin',
    },
  });
  console.log(`Seeded admin user: ${adminUser.email} (role: ${adminUser.role})`);

  // 3. Optionally upsert a sample fan user.
  if (env.SEED_DEMO_FAN_EMAIL && env.SEED_DEMO_FAN_PASSWORD) {
    const fanEmail = normalizeEmail(env.SEED_DEMO_FAN_EMAIL);
    const fanPasswordHash = await bcrypt.hash(env.SEED_DEMO_FAN_PASSWORD, BCRYPT_ROUNDS);
    const fanUser = await prisma.user.upsert({
      where: { email: fanEmail },
      update: {
        passwordHash: fanPasswordHash,
      },
      create: {
        email: fanEmail,
        name: 'Demo Fan',
        passwordHash: fanPasswordHash,
        role: 'fan',
      },
    });
    console.log(`Seeded demo fan user: ${fanUser.email} (role: ${fanUser.role})`);
  }
}

seed()
  .catch((error) => {
    console.error('Seed failed:', error.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectPrisma();
  });
