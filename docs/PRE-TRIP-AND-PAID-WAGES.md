# Pre-trip expenses and flexible crew payments

This update preserves existing users, PIN hashes, settings, trips, bills and payments. Do not reset or reseed a live database to install it.

## Expenses before departure

1. Add your real boat in **Masters & Settings → Boats**, or use **Add boat** in a trip/expense form.
2. In **Expenses → Add New Expense**, choose the boat and leave Trip on **Assign trip later**. Record the actual purchase date, product, supplier, amount, bill and any payment.
3. When the boat leaves, create the trip with its actual departure date and the same boat.
4. **Trip Details → Attach expenses** lists that boat's unassigned expenses, including fully paid purchases. Select the costs belonging to this trip and confirm. You can also use **Expenses → Trip not assigned → Assign trip**.

Assignment updates each original expense; it does not create another expense or payment. Its date, ID, bill and payment history continue with it. A purchase may precede departure, but cannot fall after a recorded return date. Expenses cannot be moved out of a linked or archived trip. Assignment checks versions and boat identity, and is atomic for a group of selected expenses.

Settlement warns about remaining unassigned expenses for the boat. A warning does not automatically assign them, since they may belong to a different voyage. Unassigned purchases remain in Supplier payables. Trip profit includes a purchase when assigned to that trip; the purchase/payment ledger is available beforehand.

Older trips without a boat remain readable with their original amounts. Select their real boat in **Edit trip** before attaching new pre-trip expenses. The update does not guess that all historical trips belonged to one boat.

## Record wages already paid

In **Crew → Add wages**, select people and their individual amounts. Turn on **Paid now** for the people already paid, or **Mark all selected as paid**. Choose a payment date.

The default is **Pay full wages; keep advances**: a ₹300 cash wage records ₹300 paid and retains any existing advance. Choose **Deduct outstanding advance** only when the wage was actually offset against the advance. The confirmation shows cash and advance recovery separately. If an advance exceeds the wage, the confirmation warns about it.

Saving creates the wages and selected payments in one transaction. Paid people have green Paid badges and appear in Payment history, with no pending wage row. Other people remain pending. Paid amounts cannot be edited or paid twice. A failed payment validation saves neither the wage batch nor its payments. Recording/paying wages deducts owner profit once.

## Pay salaries in any order

Choose any ready trip salary or land wage. Earlier unpaid rows no longer block a newer row. Final trip shares still require a completed settlement, and a payment date cannot precede its earning date or the crew member's latest recorded advance.

Each pending row previews the currently outstanding advance for that individual payment. These previews must not be summed as separate advances. Paying a selected row records its recovery once; all other rows then show the updated balance. Concurrent/stale confirmations return a conflict instead of reusing an outdated balance. Existing payment records and archived trip amounts are not recalculated.

## Update the InstaBox installation

Run in the cloud SSH terminal:

```bash
cd /data/boatcore
git fetch origin main
git show origin/main:scripts/deploy-instabox.sh > /data/boatcore-private/deploy-instabox.sh
bash /data/boatcore-private/deploy-instabox.sh
```

The script prepares a private staged build, preserves local mobile/chat/API fixes and PWA assets, merges the dependency lock, runs tests and builds before stopping the current services. Unexpected source conflicts stop the update. It installs the additive `004-pre-trip-expenses.sql` reports using the existing private SQL container, switches the build and dependencies, and checks SQL Server health through the web app. It does not change `.env`, uploaded bills, database rows or port-publishing settings. The previous code revision, build and modules are available for rollback, which the script attempts automatically on failure. Extra reporting views can remain after a rollback because they are compatible with the older app.

## Update an existing Windows ZIP project

If the GitHub upload is pending, extract the supplied updated source ZIP to a separate folder and run its `scripts/update-windows.ps1` with both `-ProjectPath` (your existing installation) and `-ReleasePath` (the extracted new `boatcore` folder). This applies the tested local package without downloading the older GitHub main branch.

Close the BoatCore API/App terminal windows first. In PowerShell, use your actual existing project path:

```powershell
$updateScript = Join-Path $env:TEMP 'boatcore-update.ps1'
Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/mageshf51/boatcore/main/scripts/update-windows.ps1' -OutFile $updateScript
& $updateScript -ProjectPath 'C:\Users\Magesh\Downloads\BoatCore-Full-Stack-Updated\boatcore'
```

The updater downloads a commit-pinned source archive, checks the release manifest, detects conflicts before writing files, and retains unrelated PWA/branding files. It keeps a code/build backup in `.boatcore-update-backups`, runs npm installation, tests and the production build. Git is only needed if a modified source file requires an automatic three-way merge; conflicting changes are never silently replaced.

Open `database/004-pre-trip-expenses.sql` in SSMS, select the **BoatCore** database and execute as your database administrator to add the reporting views and stored procedure. The operational app already uses the existing AppState/Records tables; these extra views expose boats and unassigned expenses for SSMS reports. Start the application using your existing launcher after the update.

## Install the Git bundle on InstaBox before GitHub publishing

Upload `BoatCore-Source-2026-12-09.bundle` to `/data/boatcore-transfer` using the already authenticated Windows InstaBox CLI. In the cloud SSH session:

```bash
cd /data/boatcore
git fetch /data/boatcore-transfer/BoatCore-Source-2026-12-09.bundle refs/heads/feature/pre-trip-expenses-paid-wages:refs/remotes/boatcore-update/release
git show boatcore-update/release:scripts/deploy-instabox.sh > /data/boatcore-private/deploy-instabox.sh
BOATCORE_TARGET_REF=boatcore-update/release bash /data/boatcore-private/deploy-instabox.sh
```

This installs the same tested commit from the supplied bundle. It does not need GitHub write permission. GitHub publication remains a separate pending action if the integration has refused write access. Do not run `git pull` over a local release that is ahead of GitHub main until the release commit has been published.

## Database setup and reports

Fresh setup now runs 001, 003 and 004 before application permissions. `INSTALL-ALL.sql` includes all three. Existing installations only need the additive 004 script for the new reports, without creating a new database or seeding users. `dbo.Boats`, `dbo.UnassignedExpenses` and `dbo.GetUnassignedExpenses @BoatId` expose the database-backed boat master and unassigned purchases. Salary payment projections continue using the existing immutable payment table and shared decimal calculator.
