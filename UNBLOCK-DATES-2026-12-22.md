# Unblock Dates review, 22 December 2026

Base development and origin/development matched e8c280a29620a1b2d9b402f3b218a3bceab56dd4. Clean isolated worktree on feature/unblock-dates.

Admin toolbar and date dialog only. Unblock Dates is disabled without verified blocks. The picker starts blank and binds each range to its ID and revision. Removal uses the existing read, confirmation and transactional command. End dates are exclusive. View / Edit Block remains available. At 420px and below the manual reservation button occupies the next row.

## Evidence

Baseline and final focused test passed with exit 0. An intermediate JSX parse error was corrected before the final run. Headless Chrome, installed Node 26 (functions request 22), synthetic demo data only.

    firebase emulators:exec --config firebase.test.json --project demo-thewayhome --only auth,functions,firestore "node tests/dateBlocks.browser.mjs"

Admin sign-in and customer booking calendar exercised. Toolbar geometry checked at 1440, 320 and 375 CSS pixels. At 375 the test created and edited a block, selected and cancelled an adjacent range, dismissed confirmation, confirmed removal, and checked both calendars and the adjacent lock. Existing pending conflict, stale revision, confirmed reservation race, collection counts and overview checks passed.

No physical phone, Node 22, live environment or full regression suite tested. No server, schema, permission or deployment changes.

## Rollback

Before merge, leave the feature branch unmerged. If integrated later, revert the UI/test change through review. No database migration or lock edits are required. Reverting code does not restore dates intentionally released by an administrator.

## 22 December 2026 colour adjustment

From 4b0e0f1, changed only the two date button classes and scoped styles. Chrome on demo-thewayhome showed white labels on amber (5.95:1) and green (7.13:1), darker hover (8.36:1 and 10.20:1), neutral disabled (6.15:1) and a 3px keyboard focus outline on both. Disabled state simulated in the test DOM. At 1440, 375 and 320 CSS pixels all three controls fit with 44px height. Inspected desktop and 320px toolbar captures. Reopened the synthetic owner review. No transaction or full suite rerun for this style change. Revert this follow-up commit alone to restore the previous colours.
