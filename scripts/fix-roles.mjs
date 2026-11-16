// scripts/fix-roles.mjs
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

const a = await db.user.updateMany({
  where: { studentId: { not: null }, role: "Staff" },   // the 13 TVC students
  data: { role: "Student" },
});
console.log(`Staff -> Student: ${a.count} rows`);

const b = await db.user.updateMany({
  where: { role: "STUDENT" },                            // the 56 AGS rows
  data: { role: "Student" },
});
console.log(`STUDENT -> Student: ${b.count} rows`);

await db.$disconnect();