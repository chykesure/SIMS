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

// A47 - Neon migration support (Supabase -> Neon). DATABASE_URL may now be a
// Neon endpoint. Two things must hold or the app breaks in ways that look
// random:
//   * The "-pooler" host is a PgBouncer endpoint in TRANSACTION mode. Prisma
//     must set pgbouncer=true or queries start failing with
//     "prepared statement s1 already exists / does not exist" once more than
//     one query runs in parallel (exactly the class of error EMAXCONNSESSION
//     used to produce on Supabase).
//   * Every *.neon.tech endpoint requires TLS. If sslmode is missing the
//     connection is refused, so add sslmode=require when the caller forgot it.
// Non-Neon URLs (Supabase, local Postgres, anything else) pass through
// untouched, so this is safe even if you switch back.
function appendUrlParam(url: string, key: string, value: string): string {
  if (new RegExp(`(^|\\?|&)${key}=`).test(url)) return url; // caller-set value wins
  const join = url.includes("?") ? "&" : "?";
  return `${url}${join}${key}=${value}`;
}

function withNeonParams(url?: string): string | undefined {
  if (!url || !/^postgres(ql)?:\/\//i.test(url)) return url;
  try {
    const host = new URL(url).hostname.toLowerCase();
    if (!host.endsWith(".neon.tech")) return url;
    let next = url;
    if (host.includes("-pooler")) next = appendUrlParam(next, "pgbouncer", "true");
    next = appendUrlParam(next, "sslmode", "require");
    return next;
  } catch {
    return url; // unparsable URL - leave it for Prisma to report
  }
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
        // A47 - withNeonParams first (adds pgbouncer/sslmode for Neon), then
        // the A43 pool cap. Parameter order is irrelevant: each helper only
        // appends a parameter when it is not already present.
        url: withSafePoolLimits(withNeonParams(process.env.DATABASE_URL)),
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