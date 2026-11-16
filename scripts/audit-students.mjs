// scripts/audit-students.mjs
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();

const students = await db.user.findMany({
  where: { studentId: { not: null } },
  select: { id: true, email: true, role: true, tenantId: true },
});
console.log("Student-linked users:", students.length);

// 1. Role-string distribution per tenant
const byTenant = {};
for (const s of students) (byTenant[s.tenantId] ??= []).push(s);
for (const [tid, rows] of Object.entries(byTenant)) {
  const roles = {};
  rows.forEach(r => (roles[r.role] = (roles[r.role] || 0) + 1));
  console.log(`Tenant ${tid}: ${rows.length} students, roles:`, roles);
}

// 2. Students linked to a profile but with a non-student role (the OJO case)
const wrongRole = students.filter(s => !["Student", "STUDENT", "student"].includes(s.role));
console.log("studentId set but role wrong:", wrongRole.map(r => ({ id: r.id, email: r.email, role: r.role })));

// 3. Same regNo used in MORE than one tenant (collisions)
const byReg = {};
for (const s of students) {
  const k = s.email?.toLowerCase().trim();
  if (k) (byReg[k] ??= new Set()).add(s.tenantId);
}
console.log("regNo collisions across tenants:",
  Object.entries(byReg).filter(([, ts]) => ts.size > 1));

// 4. Students with no regNo stored at all
console.log("Missing regNo:", students.filter(s => !s.email?.trim()).map(s => s.id));

// 5. Duplicate regNo within the same tenant
const seen = {};
for (const s of students) {
  const k = `${s.tenantId}:${s.email?.toLowerCase().trim()}`;
  if (seen[k]) console.log("Duplicate in one tenant:", s.email, s.tenantId);
  seen[k] = true;
}

await db.$disconnect();