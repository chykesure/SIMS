-- ==============================================================================
-- VERIFY-COUNTS.sql  (A47 - Supabase -> Neon migration check)
-- ------------------------------------------------------------------------------
-- HOW TO USE:
--   1. Open Supabase -> SQL Editor, paste this whole file, RUN, note the table.
--   2. Open Neon -> SQL Editor, paste the same file, RUN.
--   3. Every number must MATCH. Pay special attention to:
--        Student, ExamScore, ClassPosition, SubjectPosition, TeacherRemark,
--        PrincipalRemark, AttendanceRecord, Payment, PreviousTermScore, User.
--   Run it again right before you switch the .env URLs (Step 6 of
--   MIGRATE-TO-NEON.txt) so nobody typed data in between.
-- ==============================================================================

SELECT 'Tenant'              AS tbl, count(*) FROM "Tenant"
UNION ALL SELECT 'User',              count(*) FROM "User"
UNION ALL SELECT 'UserRole',          count(*) FROM "UserRole"
UNION ALL SELECT 'Student',           count(*) FROM "Student"
UNION ALL SELECT 'Teacher',           count(*) FROM "Teacher"
UNION ALL SELECT 'Parent',            count(*) FROM "Parent"
UNION ALL SELECT 'Subject',           count(*) FROM "Subject"
UNION ALL SELECT 'Class',             count(*) FROM "Class"
UNION ALL SELECT 'Session',           count(*) FROM "Session"
UNION ALL SELECT 'ExamScore',         count(*) FROM "ExamScore"
UNION ALL SELECT 'PreviousTermScore', count(*) FROM "PreviousTermScore"
UNION ALL SELECT 'StudentRecord',     count(*) FROM "StudentRecord"
UNION ALL SELECT 'ClassPosition',     count(*) FROM "ClassPosition"
UNION ALL SELECT 'SubjectPosition',   count(*) FROM "SubjectPosition"
UNION ALL SELECT 'TeacherRemark',     count(*) FROM "TeacherRemark"
UNION ALL SELECT 'PrincipalRemark',   count(*) FROM "PrincipalRemark"
UNION ALL SELECT 'Resumption',        count(*) FROM "Resumption"
UNION ALL SELECT 'SchoolSettings',    count(*) FROM "SchoolSettings"
UNION ALL SELECT 'AttendanceSession', count(*) FROM "AttendanceSession"
UNION ALL SELECT 'AttendanceRecord',  count(*) FROM "AttendanceRecord"
UNION ALL SELECT 'CbtQuestion',       count(*) FROM "CbtQuestion"
UNION ALL SELECT 'CbtExam',           count(*) FROM "CbtExam"
UNION ALL SELECT 'CbtAttempt',        count(*) FROM "CbtAttempt"
UNION ALL SELECT 'Assignment',        count(*) FROM "Assignment"
UNION ALL SELECT 'Submission',        count(*) FROM "Submission"
UNION ALL SELECT 'FeeType',           count(*) FROM "FeeType"
UNION ALL SELECT 'FeeAssignment',     count(*) FROM "FeeAssignment"
UNION ALL SELECT 'Payment',           count(*) FROM "Payment"
UNION ALL SELECT 'IncomeExpense',     count(*) FROM "IncomeExpense"
UNION ALL SELECT 'Voucher',           count(*) FROM "Voucher"
UNION ALL SELECT 'Announcement',      count(*) FROM "Announcement"
UNION ALL SELECT 'AdmissionRecord',   count(*) FROM "AdmissionRecord"
UNION ALL SELECT '_prisma_migrations', count(*) FROM "_prisma_migrations"
ORDER BY 1;
