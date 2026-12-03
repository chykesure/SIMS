CHYKSYS A41 FIX BATCH - REMARK DROPDOWNS + PLAN LIMITS THAT REACH SCHOOLS
=========================================================================
2 files replaced. No database push needed. No new files.

WHAT IS FIXED
-------------
1. Report Card Remarks dialog - the Teacher's remark and Principal's
   comment cells now have a DROPDOWN on top of each box, exactly like the
   old Exams page comments panel:
   - The dropdown lists your school remark bank (the standard remarks saved
     in Settings -> Remarks) AND any remark already typed or saved in that
     class, so saved data always shows up.
   - The box underneath is still editable for custom remarks.
   - Mail-merge and "Save all remarks" work exactly as before.
2. Plan limits now reach schools already on the plan: when you edit a plan
   in the dev dashboard (especially Number of users / Max staff), the new
   limits are pushed immediately to every school currently on that plan.
   The success message now tells you how many schools were updated, e.g.
   "Plan "Basic" updated successfully. 5 school(s) on this plan now use
   the new limits."
   This covers both the staff limit and the student limit. The usage bar
   on each school's Subscription page and dashboard updates automatically
   because those pages read the same stored limit.

HOW TO APPLY - OPTION 1 (PowerShell, one command)
-------------------------------------------------
Save the zip anywhere, then in PowerShell:

  Expand-Archive -Path "C:\path\to\chyksys-update-A41.zip" -DestinationPath "C:\Users\Pascal\Documents\mypro\schooldesk-clean" -Force

(The same drag-into-terminal trick works: type Expand-Archive -Path " then
drag the zip in, close the quote, add the rest.)

HOW TO APPLY - OPTION 2 (Windows Explorer)
------------------------------------------
Right-click the zip -> Extract All... -> Change destination to
C:\Users\Pascal\Documents\mypro\schooldesk-clean -> Replace the files in
the destination.

FILES REPLACED
--------------
  src/app/api/dev/plan-config/route.ts   <- a41-api-dev-plan-config-route.ts
  src/components/results/result-view.tsx <- a41-result-view.tsx
(The a41- names are only the download names - do not create new files with
those names. Delete APPLY-README.txt from your project root after extracting.)

VERIFY AFTER APPLYING
---------------------
  npx tsc --noEmit
  -> must show ONLY the 7 known budgets errors (2 in budgets/route.ts,
     5 in budget-view.tsx). Zero new errors.

QUICK TEST
----------
1. Dev dashboard -> edit a plan's max staff (e.g. 3 -> 10) -> Save.
   The toast must say "...N school(s) on this plan now use the new limits."
2. Log into a school on that plan -> Teachers page -> the limit message and
   the Subscription page usage bar must show the NEW number.
3. Results page -> Report Card Remarks -> each remark cell has a dropdown;
   picking an entry fills the box; typed text and Save all remarks work;
   the printed card still shows the remark.
