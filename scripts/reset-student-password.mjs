// scripts/reset-student-password.mjs
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();
const regNo = "TVC/2026/2027/0060";

// Login route looks students up in the EMAIL column (A38-5),
// so query there — the User model has no regNo field.
let user = await db.user.findFirst({
  where: { email: { equals: regNo, mode: "insensitive" } },
});

if (!user) {
  // Fallback: maybe this student's regNo lives in username instead
  user = await db.user.findFirst({
    where: { username: { equals: regNo, mode: "insensitive" } },
  });
  if (user) console.log("Found by username (not email):", user.id);
}

if (user) {
  await db.user.update({
    where: { id: user.id },
    data: { password: await bcrypt.hash("student123", 10) },
  });
  console.log("Password reset to student123 for:", {
    id: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
  });
} else {
  console.log("No user row matches that regNo. Here is how the TVC batch is actually stored:");
  const batch = await db.user.findMany({
    where: {
      OR: [
        { email: { contains: "TVC/2026/2027", mode: "insensitive" } },
        { username: { contains: "TVC/2026/2027", mode: "insensitive" } },
      ],
    },
    select: { id: true, email: true, username: true, role: true },
    take: 20,
  });
  console.log(
    batch.length
      ? batch
      : "Nothing containing TVC/2026/2027 at all — the seed never created this student (likely a partial seed from the earlier DB connection resets). Re-run POST /api/auth/seed."
  );
}

await db.$disconnect();