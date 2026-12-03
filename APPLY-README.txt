CHYKSYS CUMULATIVE UPDATE - A39-4 + A39-5 + A40 (16 files)
==========================================================

This zip contains full replacement files with the SAME folder layout as your
project. Extracting it over your project root updates everything in one move.

WHAT THIS ZIP CONTAINS
----------------------
A39-4  Passage/article support for CBT questions (runner, print paper,
       teacher grading view, fixed submit route).
A39-5  Passage-first CSV bulk import (question bank page).
A40    Teacher report-card remarks + mail-merge + bulk remark entry,
       attendance on the printed report sheet, delete buttons removed
       from the teacher portal, student dashboard "Latest Scores" removed,
       and plan limits on teachers/users made EFFECTIVE.

HOW TO APPLY - OPTION 1 (PowerShell, one command)
-------------------------------------------------
Right-click the Start button, choose "Terminal" or "PowerShell", paste:

  Expand-Archive -Path "$HOME\Downloads\chyksys-update-A39-4-to-A40.zip" -DestinationPath "C:\Users\Pascal\Documents\mypro\schooldesk-clean" -Force

(Adjust the download path if your browser saved the zip elsewhere.
-Force makes it overwrite the existing files without asking.)

HOW TO APPLY - OPTION 2 (Windows Explorer)
------------------------------------------
1. Right-click the zip -> Extract All...
2. When asked where, browse to:
   C:\Users\Pascal\Documents\mypro\schooldesk-clean
3. Tick "Do this for all files" and choose "Replace the files in the
   destination".
The two new folders (api/results/remarks and api/results/attendance) are
created automatically for you.

AFTER EXTRACTING
----------------
1. This README file (APPLY-README.txt) lands in your project root - you can
   delete it after extracting.
2. VSCode picks up the changes automatically; if your dev server was
   running, stop it and run "npm run dev" again.
3. Verify with:  npx tsc --noEmit
   -> must show ONLY the 7 known budgets errors (2 in budgets/route.ts,
      5 in budget-view.tsx). Zero new errors.
4. No database push is needed for A39-5 / A40. If you have not yet done the
   A39-4 production push (CbtQuestion.passage + CbtExamSitting/releaseMode),
   run that against the Supabase port-6543 pooler URL BEFORE deploying.
