# Verification — 9 December 2026

## Completed

- `npm test`: 31 passed. Includes API idempotency and guest enforcement, advance recovery in arbitrary payment order, atomic paid-on-create wages, pre-trip expense assignment, bill/payment preservation, persistence across restart, update conflict handling and deployment rollback.
- `npm run build`: API TypeScript and Next.js production build passed for all application routes.
- Playwright: 16 passed, covering mobile iPhone 13 viewport and desktop Chromium. Includes expense entry/assignment with dates before departure, wages paid on creation, paying newer salaries while older salaries remain, captain-only half share, buyer dues, guest restrictions, English/Tamil, trip entry and team chat.
- Page-width assertions passed on tested mobile/desktop pages. Browser tests use isolated demo data; no live cloud database was used.
- `npm audit --audit-level=high`: zero vulnerabilities. The lock update moves cross-spawn from the original vulnerable version to 7.1.2 and update tooling retains compatible existing audit patches.
- Cloud deployment tests use temporary Git repositories and stub service/database commands. They verify successful switching, build failure before downtime, health failure rollback, bundle installation without GitHub write access, preservation of local source fixes, PWA files, configuration and uploaded bills.
- Windows source updater tests verify conflict detection before writes, private/data path protection, rollback, CRLF input and paths containing spaces. The updater does not require a local Git repository for unmodified ZIP projects.

## Environment-specific checks

SQL Server is not installed in the development workspace. The new SQL script adds reporting views and a procedure without changing business rows; existing AppState/Records and salary projection tables remain the operational store. The InstaBox deployment script applies the new SQL objects to the existing private SQL container and verifies SQL Server health afterward. That deployment must still be run in the owner's authenticated cloud session.

The PowerShell launcher has not been executed on the user's Windows laptop. Run the supplied local updater there after closing the existing API/App processes, then execute `004-pre-trip-expenses.sql` in SSMS for the new reporting views. Existing operating records do not need resetting or reseeding.
