CHYKSYS A42 FIX BATCH - REPORT CARD NUMBERS THAT TALLY + REMARKS + ATTENDANCE
+ STUDENT RENAME CASCADE
=============================================================================
9 files replaced (2 of them are NEW files). No database push needed.

WHAT IS FIXED (the 8 reported problems)
---------------------------------------
1. AVERAGE not matching the subjects on the report sheet
   There was ONE bug behind this: the printed sheet listed every score row
   in the class register (including blank rows, duplicate subjects and
   subjects that belong to another department, e.g. a Science subject on an
   Art student's sheet), but the stored Average was computed over a
   DIFFERENT, filtered list. The two now use ONE rule (new file
   src/lib/results-shared.ts):
     - a subject counts only when it has at least one mark (CA or exam > 0)
     - a subject entered twice counts once (latest entry wins)
     - subjects outside the student's department are excluded
       (subjects with no department and students with no department are
       treated as "take everything", as before)
   The same rule now runs in /api/results/compute, in the printed report
   sheet (via /api/exams?...&countable=1) and in the student portal.

2. Values now print at 2 DECIMAL PLACES
   Average and percentage print as e.g. 53.33 everywhere: performance
   table, report card summary, cumulative average column, and the student
   portal (cards + printed sheet). Totals stay whole numbers.

3. PASSED / FAILED counts now tally between the performance table and the
   printed report
   The printout used to count blank score rows as "Failed" (they were
   hidden on the sheet but still counted) and counted other-department
   subjects and duplicates. Both surfaces now count the SAME countable
   subject list, pass mark unchanged (40).

4. REMARKS now show on the STUDENT portal
   /api/portal/student/results now returns teacherRemark +
   principalRemark, and the student's printable report card now has
   "Class Teacher's Remark" and "Principal's Comment" sections - the same
   remarks the admin sheet prints.

5. ATTENDANCE shows "days present out of days school opened"
   The report sheet line now reads e.g.
   "Attendance: Present 96 - Absent 26 - out of 122 days school opened".
   Present/Absent come from the Attendance module registers (one mark per
   day), and the "122" is the "Days school opened" figure saved in the
   Results page Term info dialog. The line now prints even when the term
   window or the registers are missing (it falls back to showing the
   days-opened figure only).

6. TEACHERS CAN ENTER REMARKS from the Teachers' Portal
   Already supported (Teachers' Portal -> Results -> "Report Card Remarks"
   button - per-student grid, dropdown bank, mail-merge, save). No change
   needed; if you did not see that button before, your live build was old.

7. TEACHER/PRINCIPAL REMARKS NOT REFLECTING - fixed
   The printed sheet used a fuzzy lookup over ALL remark rows: any remark
   saved WITHOUT a student name (a bank/template row) matched EVERY
   student, and remarks saved under a slightly different term text never
   matched. There is now ONE lookup rule (pickStudentRemark): per-student
   rows only, exact session + term, case/space-insensitive name match,
   newest row wins. Admin sheet, remarks dialog and student portal all use
   it, so what you save is exactly what prints.
   NOTE: generic bank remarks (saved without a student name) no longer
   appear on report cards - they are dropdown templates only.

7b. STUDENTS SEEING RECENT SCORES ON THEIR DASHBOARD
   Already removed in the A40 code (dashboard no longer receives raw score
   rows). Applying this zip brings your deployment up to date.

8. ATTENDANCE MISSING FOR A PARTICULAR STUDENT when printing - fixed
   The attendance API matched the student by EXACT name (Postgres is
   case-sensitive), so "JOHN OJO" on the report vs "John Ojo" in the
   student list silently returned zeros. Matching is now
   case/space-insensitive inside the class (or by studentId from the
   portal). Also, make sure the Term info dialog (Results page) has the
   term open date, next term begin date and Days school opened filled -
   those dates decide which registers belong to the term.

9. CHANGING A STUDENT'S NAME now follows the student everywhere - NEW
   Scores and report cards are linked to the student by NAME TEXT (the
   score tables store no student id), so editing a name used to leave all
   the entered scores, averages, positions, remarks and attendance marks
   under the old name - the renamed student's report card came out blank
   or without remarks. Now, when you edit a student's name on the
   Students page, the new name is written automatically into:
     - every score row entered under the old name (all sessions/terms)
     - the stored term results (Total, Average, Passed, Failed)
     - class positions (broadsheet + report card position line)
     - teacher and principal report card remarks
     - attendance registers, CBT attempts, submissions, fee payments
     - the student's portal login display name
   Matching is case/space-insensitive ("JOHN  OJO" follows "John Ojo").
   Safety: if another student in the school still bears the exact old
   name, the sweep is limited to the renamed student's class so the other
   student's records are never touched. Historical printed PDFs keep the
   name they were printed with - only live screens update.

FILES REPLACED / ADDED
----------------------
  src/lib/results-shared.ts                        <- NEW file (shared rule)
  src/app/api/students/route.ts                    <- rename cascade
  src/app/api/results/compute/route.ts
  src/app/api/exams/route.ts
  src/app/api/results/attendance/route.ts
  src/app/api/results/remarks/route.ts
  src/app/api/portal/student/results/route.ts
  src/components/results/result-view.tsx
  src/components/student/student-results.tsx
(The a42- naming note does not apply here; the zip keeps proper paths.)

HOW TO APPLY - OPTION 1 (PowerShell, one command)
-------------------------------------------------
  Expand-Archive -Path "C:\path\to\chyksys-update-A42.zip" -DestinationPath "C:\Users\Pascal\Documents\mypro\schooldesk-clean" -Force

HOW TO APPLY - OPTION 2 (Windows Explorer)
------------------------------------------
Right-click the zip -> Extract All... -> Change destination to
C:\Users\Pascal\Documents\mypro\schooldesk-clean -> Replace files.
Then delete APPLY-README.txt from the project root and REDEPLOY
(npm run build / your usual deploy). A restart/redeploy is required -
the fixes live in API routes, not just the UI.

VERIFY AFTER APPLYING
---------------------
  npx tsc --noEmit
  -> must show ONLY the 7 known budgets errors (2 in budgets/route.ts,
     5 in budget-view.tsx). Zero new errors.

ONE-TIME STEP AFTER DEPLOYING (important)
-----------------------------------------
On the Results page, for each class + term, press "Recompute" once.
Stored averages/passed/failed were produced by the OLD rule; recomputing
rebuilds them with the new one so every screen agrees. The student portal
sheet is consistent immediately (it counts from the subject list), but the
performance table needs the recompute.

QUICK TEST
----------
1. Results page -> pick class + term -> Recompute -> open a student's
   Report: subject list, Total, Average (2 dp), Passed, Failed must agree
   with the performance table row.
2. Print the same report: the attendance line shows
   "Present X - Absent Y - out of 122 days school opened"
   (122 = whatever you saved as Days school opened in Term info).
3. Report Card Remarks -> type a teacher + principal remark for one
   student -> Save -> reopen that student's report card -> remarks show.
4. Log in as that STUDENT -> Results -> print report -> the same remarks
   and the same attendance line appear; Passed/Failed match.
5. Student dashboard shows NO recent scores list.
6. Edit a student's name on the Students page (one that already has
   scores). Reopen the report card: subjects, average, passed/failed,
   position, remarks and attendance all appear under the NEW name, and
   the old name no longer appears anywhere.
