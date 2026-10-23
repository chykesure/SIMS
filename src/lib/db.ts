import { PrismaClient } from '@prisma/client'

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
        url: process.env.DATABASE_URL,
      },
    },
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

// Handle hot reload — close old connections
if (process.env.NODE_ENV === 'development') {
  process.on('beforeExit', async () => {
    await db.$disconnect()
  })
}