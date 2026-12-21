# The Way Home production release

This is a future runbook. No step authorizes production changes. Obtain separate owner approval for deployment, financial activation, email commissioning, VAT and DNS. Keep the approved artifacts and record the commit, operator, timestamps and verification results.

## Before the maintenance window

1. Confirm project `thewayhome-f20bd`, Firestore `(default)`, production hosting site, authorized domains and the suitability of region `africa-south1`. Record the current hosting release, deployed rules, callable revision, environment settings, IAM grants and secret version IDs. Preserve the current production assets and configuration outside the deployment directory.
2. Check both existing owners can sign in with passwords. Compare their UIDs with the two entries in `firestore.production.rules`. Verify the runtime identity `twh-production-finance@thewayhome-f20bd.iam.gserviceaccount.com` has the required Firestore data permissions scoped to the default database and accessor permission only on the SMTP secret. Check effective inherited roles and negative access to `owner-review`. Check the reverse isolation for the review runtime. Never deploy review or emulator rules to production.
3. Complete the private settings and numbering checks below before any issuance. Obtain approval for the payment wording, copy mailbox, deadline policy and guest billing requirements.
4. Use Node.js 22. Run a clean Functions install with `npm ci --engine-strict` inside `functions`. From the project root run `npm test`, `npm run test:browser`, `npm run test:refunds`, `npm run test:invoices`, `npm run test:review`, `npm run lint`, `npm run build` and `npm run build:review`. Only use demo emulators for automated writes.
5. The ordinary build is noindex. The final domain build is `npm run build:live`. Both write `dist`. Archive each separately and verify its hash. Never publish `dist-owner-review` to production. Neither build flag grants backend permission. With finance disabled the new frontend cannot take bookings. Never publish that artifact as a working booking site.

## Read-only preflight (owner authorization required)

Use an approved read-only operator. Run these metadata checks without changing the active project, enabling APIs or reading customer documents. If prompted to enable services, stop. Keep results private.

~~~powershell
gcloud auth list --filter=status:ACTIVE
gcloud projects describe thewayhome-f20bd
gcloud firestore databases list --project=thewayhome-f20bd
gcloud projects get-iam-policy thewayhome-f20bd --format=json
firebase hosting:sites:list --project thewayhome-f20bd
gcloud functions list --project=thewayhome-f20bd
~~~

Compare deployed rules, hosting target, Auth providers, billing plan and runtime grants in the consoles. Check both owner UIDs against functions/index.js and firestore.production.rules with the owners. Use IAM Policy Troubleshooter for inherited and conditional access. Stop on any cross-database access, unknown target or missing rollback artifact. Obtain separate approval for billing, IAM changes, data access, backups and restoration tests. Agree a budget alert and retention period before chargeable work.

## Private settings and numbering

After authorized inventory, compare every annual invoiceCounters/{year}.last with invoices document IDs, account references, documentJobs, issuedDocuments and any external numbering records. Group versions under one reference and check each reference belongs to one account. Stop for reconciliation on missing or invalid counters with existing numbers, duplicates, conflicting owners or a counter below the highest suffix. Preserve higher counters and all previous prefixes. Never reset a sequence. Propose INV-YYYY-0001 using the South African issue year. Start at 0001 only for a verified unused year. Otherwise continue the existing annual counter plus one, even across a prefix change. Obtain explicit owner sign-off before selecting INV. No manual seed is required for a genuinely empty year. First confirmation allocates the number transactionally.

During the authorized cutover, keep customer traffic and confirmations paused. In Advanced Options open Business Settings. Compare saved values before changing anything.

- Enter The Way Home, 1 Ibis Street, Vredenburg, Western Cape, 7380, South Africa, landline/fax +27 22 713 3134, mobile/WhatsApp +27 72 375 6637, info@thewayhome.co.za and https://thewayhome.co.za/.
- Enter FNB and the account number directly from the owner's verified invoice. Have the second administrator compare all digits privately. Leave holder, type and branch blank. Stop if existing information conflicts. Proposed instructions are "Please use the invoice reference as your payment reference." Confirm wording with the owner. Never copy account details into public configuration, logs or source control.
- Set adjustable deposit to 50% and the approved prefix only after the sequence checks. Review the copy address and deadline before saving. In Pricing > VAT Settings verify VAT off and registration empty. Stop on unexpected live VAT settings. Preserve previous agreements.
- Reopen settings as the second owner, compare saved values and check public pricing contains no banking information. Check a separately authorized outstanding document and a settled one with email held. Issuing a document consumes a number even during commissioning. Use isolated synthetic data for routine checks.

## Backup and inventory

- Before any live changes, obtain a complete [managed export](https://firebase.google.com/docs/firestore/manage-data/export-import) of the default database including subcollections to a private, approved, location-compatible bucket. During the write freeze, repeat the export to a unique path and wait for completion. An example for an authorized operator follows.

```text
gcloud firestore export gs://APPROVED_BUCKET/UNIQUE_RELEASE_PATH --database="(default)" --project=thewayhome-f20bd
```

- Verify recovery in an isolated database without production credentials or outbound mail. Check booking IDs, totals, night ownership, payment history, counters, PDF parts and queue states. Retain the operation ID, export metadata URI, recovery evidence and access restrictions. Back up Auth separately under the owner's access policy. Firestore exports do not contain Auth or deployment configuration.
- Obtain a separate authorized, redacted, local JSON snapshot matching `tests/finance-history.fixture.json`. A managed export is not JSON. Run `npm run finance:inventory -- PATH_TO_JSON --dry-run` outside any public directory. Resolve flagged issues, compare counts against the export and retain the report securely. Never assume a missing payment is zero. No bulk write tool is included. Reconcile only verified amounts through the owner workflow.

## Finance and SMTP controls

- Keep `TWH_PRODUCTION_FINANCE_ENABLED` unset or false and `TWH_EMAIL_MODE` held by default. Use project-scoped runtime configuration outside source control. The build flag `VITE_PRODUCTION_FINANCE` must be the exact string `true` for the approved release only. Never put credentials in Vite variables.
- Provision the [Secret Manager JSON secret](https://firebase.google.com/docs/functions/config-env) `TWH_SMTP` before deploying the callable. An empty JSON object is sufficient for a held-only deployment. Enter provider values through a protected console or secure input, never in source, shell arguments or logs. Required keys are `SMTP_HOST`, string `SMTP_PORT`, `SMTP_TLS` (implicit or starttls), `SMTP_USER`, `SMTP_SECRET`, `SMTP_FROM` (info@thewayhome.co.za) and `SMTP_REPLY_TO`. Set boolean `SENDER_VERIFIED` true only after provider authorization, domain authentication and sender checks. Confirm SPF, DKIM, DMARC, existing MX records and bounce monitoring with the provider. Redeploy only the production callable after rotation.
- Held events stay held. For a separately approved test use `TWH_EMAIL_MODE=test-recipient` and a single approved `TEST_RECIPIENT` in the secret. Use only synthetic reservations in a controlled window. Test messages contain the actual attached PDF and omit BCC. Keep normal customer traffic paused during this test. Verify the deposit confirmation, final invoice and sender with the recipient. Do not send live guest data to a test mailbox.
- Change to `TWH_EMAIL_MODE=live` only with explicit owner approval. Final invoices copy the saved business mailbox. Deposit confirmations go only to the guest. Queued events from a different mode or revision or at least ten minutes old are held. No historical replay. Check Invoices for states and PDF errors. Mail-server acceptance does not prove inbox delivery. Review failed, uncertain, interrupted and repeated settlement events against provider records. Production manual resend is disabled. Never retry a payment to recover an email.

## SEO release checks

The approved booking baseline is 84ac453. Keep TWH-V3 Hosting and productionfinance on the same approved source revision. Older functions lack the atomic manual payment and pending refund/decline operations. No production Firestore rule change is required by SEO. Compare deployed rules with firestore.production.rules before the maintenance window. If identical, skip rules publication in step 2. If different, review the differences and obtain approval before replacing them. Do not loosen private collection access.

Use the following PowerShell in a fresh local shell for verification only. The output directories are ignored. The demo config copies the release Hosting rules, changing only the public directory and local emulator options. Never deploy this config or these finance-disabled test artifacts. Use a clean dist from the separately approved release for Hosting.

~~~powershell
$env:VITE_PRODUCTION_FINANCE='false'
foreach ($mode in 'production','owner-review','preview','live') {
  npm.cmd run build -- --mode $mode --outDir "seo.local/$mode"
  if ($LASTEXITCODE) { throw "Build failed for $mode" }
}
$env:TWH_PREVIEW_DIR='seo.local/preview'
node tests/preview.browser.mjs
if ($LASTEXITCODE) { throw 'Preview failed' }
node -e "const {hosting}=require('./firebase.json');hosting.public='live';require('fs').writeFileSync('seo.local/firebase.json',JSON.stringify({hosting,emulators:{hosting:{host:'127.0.0.1',port:5194},ui:{enabled:false}}}))"
firebase.cmd emulators:exec --config seo.local/firebase.json --project demo-thewayhome --only hosting "node tests/seo.mjs"
if ($LASTEXITCODE) { throw 'SEO verification failed' }
~~~

Only live mode includes the sitemap, canonical and public indexing. Standard and owner-review builds must remain noindex. Preview must have no admin bundle or Firebase connections. Verify that admin URLs return the admin HTML with noindex, nofollow in both metadata and X-Robots-Tag. The admin regex accepts the Windows emulator's backslash separators as well as URL slashes. Exact legacy paths avoid an emulator glob conversion issue.

## Controlled cutover

1. After backup and deployment approval, stage only the disabled [production callable](https://firebase.google.com/docs/functions/manage-functions) with `firebase deploy --config firebase.json --project thewayhome-f20bd --only functions:productionfinance`. Stop on any proposed deletion or other function change. Confirm the expected Node 22 runtime, service name, project, revision, default database, secret binding and disabled response. Do not use an unrestricted deploy.
2. Prepare a finance-enabled release artifact only after activation approval. Freeze booking changes, finish the final backup and inventory, then, only if required after the rules comparison, publish only `firestore.production.rules` via `firebase deploy --config firebase.json --project thewayhome-f20bd --only firestore:rules`. Check direct writes fail for stale clients and owners. Check public availability and rate reads. This is a maintenance window until frontend and backend are ready.
3. Set the approved server finance flag to true, keep email held, redeploy only the production callable and verify both owner sessions. Publish the approved artifact with `firebase deploy --config firebase.json --project thewayhome-f20bd --only hosting` after confirming the default hosting target. Complete the private settings checklist before confirmations. Verify pricing, quote preservation, reservations, payment status, availability and invoices, using only separately authorized commissioning records. Check the review site remains isolated. Stop if real data differs from inventory or any email escapes hold.
4. Reopen traffic only after owner acceptance. Monitor errors, unresolved queue events, counters and duplicate references. Release live email and VAT separately under their own approvals. Keep the noindex build until the canonical domain is ready.

## Rollback

- Pause traffic and set mail to held. Disable financial writes by reverting to a disabled production revision or redeploying the production callable with its flag off. Check for in-flight work and revoke provider credentials if needed. Record the last confirmed operation, invoice counter and SMTP acceptance state.
- Before any new ledger writes, restore the verified prior hosting release and matching production rules only after confirming the prior data model still applies. After ledger writes, keep restrictive rules and roll back only to a compatible release. Keep a maintenance page if none exists.
- Preserve all post-backup transactions, documents and audit records. Compare an isolated restore with current data, reconcile differences and seek separate approval for repair. Never overwrite the live ledger, rewind invoice numbering or replay mail queues as a routine rollback. Verify both owners, guest reads, availability, balances and email hold before reopening.

## Domain and Search Console

1. Obtain registrar, current DNS and hosting access. Export the existing zone, verify email records, collect old sitemaps, access logs and legacy URLs. The following permanent redirects were verified against original navigation or the old sitemap and local targets. Recheck them on the final host. Test HTTPS, path and query preservation, avoid loops and exclude admin routes. Verify control and certificates for both apex and www before redirecting www to the apex.

   | Legacy path | Replacement |
   | --- | --- |
   | /index.php | / |
   | /vredenburg-accommodation.php and /vredenburg-self-catering.php | /#accommodation |
   | /vredenburg-guest-houses.php and /paternoster-guest-houses.php | /#contact |
   | /paternoster-accommodation.php | /#booking |
   | /sitemap.html | /sitemap.xml |

   Retire /links.php and the links-* travel directories with 404. Verify unknown routes also return 404. Check both direct navigation and links with query strings. Section fragments scroll after React mounts. Check the original HTTP www routes in particular. Preserve paths and query strings when redirecting hosts. Configure the apex as the primary Hosting domain and www as its redirect. Verify both domains in Firebase Authentication's authorized domains and retain the existing authentication domain. Keep a copy of prior DNS values, TTLs and the previous host available for rollback. Never route writes to an incompatible old booking system after ledger changes.

2. After owner approval, in [Search Console](https://support.google.com/webmasters/answer/34592?hl=en) add the Domain property `thewayhome.co.za`. Add Google's exact verification TXT record alongside existing records and verify ownership. Preserve mail and verification records through any later DNS cutover.
3. Publish the approved live-mode artifact only after the domain is ready. Verify HTTPS, canonical and Open Graph URLs, the lodging JSON-LD, the social image, admin and review noindex, and the absence of the design reference. Check responsive images, gallery, map loading and booking flow on a real phone. Run a mobile performance audit against the final host.
4. Inspect the home URL and test the live page. Only after launch approval submit [the sitemap](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap) at `https://thewayhome.co.za/sitemap.xml` through the Sitemaps report. Monitor indexing, canonical selection, 404s and mobile Core Web Vitals.
