import { PrismaClient } from '@prisma/client'

// A43 - keep every instance's pool inside Supabase's session-mode ceiling
// (EMAXCONNSESSION: pool_size 15). Prisma's default pool is (CPU cores x 2) + 1
// connections PER server instance, so two or three instances alone can eat all
// 15 and every screen starts failing with "max clients reached". If the
// connection string does not set its own limits, cap it at 5 connections per
// instance and let busy queries wait up to 30s for a free one.
function withSafePoolLimits(url?: string): string | undefined {
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return url;
  if (/(^|\?|&)connection_limit=/.test(url)) return url; // user-set limit wins
  const join = url.includes("?") ? "&" : "?";
  return `${url}${join}connection_limit=5&pool_timeout=30`;
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // A37-12 - log errors + warnings only. 'query' logged every SQL statement
    // to the console, which slows each query down and holds pool connections
    // open longer - a direct contributor to Supabase EMAXCONNSESSION spikes
    // (pool_size 15 in session mode).
    log: ['error', 'warn'],
    datasources: {
      db: {
        url: withSafePoolLimits(process.env.DATABASE_URL),
      },
    },
  })

// A44 - cache the singleton in EVERY environment, not just dev. In production
// the server runtime can reload this module (cold starts / per-route bundles);
// without the global cache each reload built a NEW PrismaClient with its own
// pool, quietly multiplying connections past Supabase's session-mode ceiling
// (EMAXCONNSESSION pool_size 15) even though the code "looked" shared.
globalForPrisma.prisma = db

// Handle hot reload — close old connections
if (process.env.NODE_ENV === 'development') {
  process.on('beforeExit', async () => {
    await db.$disconnect()
  })
}