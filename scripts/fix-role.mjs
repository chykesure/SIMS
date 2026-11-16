// scripts/fix-role.mjs
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
await db.user.update({
  where: { id: "cmuzc76v40003ju09rr92n85m" },
  data: { role: "Student" },   // ← paste the EXACT string from step 1
});
console.log("done");
await db.$disconnect();