// scripts/inspect-roles.mjs
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

// 1. All distinct role strings in the system
const roles = await db.user.findMany({ distinct: ["role"], select: { role: true } });
console.log("Distinct roles:", roles);

// 2. A few known-good student accounts
const students = await db.user.findMany({
  where: { studentId: { not: null } },
  select: { id: true, email: true, username: true, role: true, studentId: true, tenantId: true },
  take: 3,
});
console.log("Sample student accounts:", students);

// 3. The broken row, including any UserRole rows
const target = await db.user.findFirst({
  where: { email: { equals: "TVC/2026/2027/0060", mode: "insensitive" } },
  include: { userRoles: true },
});
console.log("Target row:", {
  role: target.role,
  studentId: target.studentId,
  tenantId: target.tenantId,
  userRoles: target.userRoles,
});

await db.$disconnect();