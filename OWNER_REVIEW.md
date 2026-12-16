# Phase 1G owner review

No remote command below has been run. Only proceed after the owner approves the resource changes and potential charges. Use PowerShell from the repository root with Node.js 22, current Firebase CLI and Google Cloud CLI installed and signed in to the authorized accounts. The project needs billing for second-generation Functions and an additional Firestore database. Do not enable billing as part of these instructions.

## Boundaries

| Resource | Review only |
| --- | --- |
| Firebase project and Authentication | Existing `thewayhome-f20bd` and the existing password account |
| Hosting | Secondary site `thewayhome-f20bd-review` serving only `dist-owner-review` |
| Firestore | Named native database `owner-review`, Johannesburg |
| Callable | Second-generation `ownerreview` in `africa-south1`, Node.js 22 |
| Runtime | `twh-owner-review@thewayhome-f20bd.iam.gserviceaccount.com`, 0–2 instances, 512 MiB, one CPU, concurrency 4 |

The public booking route accepts validated test requests. Public reads cover sample pricing, periods and availability. All client writes are denied. Password sign-in with the existing owner UID is required for private administrator operations. Review data includes private test PDFs and offline MIME captures. No SMTP client is connected. Use fictional guest, VAT and banking details. Do not use real funds.

The site is public to anyone with its URL. The robots directives discourage indexing and provide no access control. The shared Firebase account still has its existing production rights outside this site. Never invite someone else to sign in as the owner. Never copy production data into review.

## Local verification

```powershell
if ((node -p "process.versions.node.split('.')[0]") -ne '22') { throw 'Use Node 22' }
npm.cmd ci
if ($LASTEXITCODE) { throw 'App install failed' }
npm.cmd ci --prefix functions
if ($LASTEXITCODE) { throw 'Functions install failed' }
npm.cmd run test:review
if ($LASTEXITCODE) { throw 'Review emulator checks failed' }
npm.cmd run build:review
if ($LASTEXITCODE) { throw 'Review build failed' }
```

The test uses the local demo project, Auth on 19098, Firestore on 18082 and Functions on 15003. The browser test uses port 5191. A built review bundle targets the real project. Do not serve it to testers until the remote setup is verified. The offline preview still uses `npm.cmd run build -- --mode preview` and cannot sign in.

## Remote preflight after approval

Run each block in the same PowerShell session. Check the active accounts, billing status, current resources and organization policies first. The deployer needs permission to create the listed resources, set the conditional IAM binding and act as the review service account. Review any prompts for enabling required APIs, build storage or artifact retention. Stop on unexpected changes, existing resources of unknown ownership or a request to change production access.

```powershell
$ErrorActionPreference = 'Stop'
$project = 'thewayhome-f20bd'
$site = 'thewayhome-f20bd-review'
$db = 'owner-review'
$region = 'africa-south1'
$sa = "twh-owner-review@$project.iam.gserviceaccount.com"
$config = 'firebase.review.json'
function Invoke-ReviewCommand {
  param([string]$Tool, [string[]]$Arguments)
  & $Tool @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Tool failed" }
}
Invoke-ReviewCommand 'firebase.cmd' @('hosting:sites:list','--project',$project)
Invoke-ReviewCommand 'gcloud.cmd' @('firestore','databases','list','--project',$project)
Invoke-ReviewCommand 'gcloud.cmd' @('iam','service-accounts','list','--project',$project)
Invoke-ReviewCommand 'gcloud.cmd' @('functions','list','--project',$project)
Get-ChildItem -LiteralPath functions -Force -Filter '.env*'
```

Confirm the IDs are unused before first provisioning. Site IDs are globally unique. If unavailable, stop and update the reviewed site and allowed origins together. Do not select the default site. Do not include production environment files, SMTP credentials or service account keys. The function uses platform credentials.

## One-time provisioning after approval

```powershell
Invoke-ReviewCommand 'firebase.cmd' @('hosting:sites:create',$site,'--project',$project)
Invoke-ReviewCommand 'gcloud.cmd' @('firestore','databases','create',"--database=$db","--location=$region",'--type=firestore-native','--project',$project)
Invoke-ReviewCommand 'firebase.cmd' @('deploy','--only','firestore:rules','--config',$config,'--project',$project)
Invoke-ReviewCommand 'gcloud.cmd' @('iam','service-accounts','create','twh-owner-review','--display-name=The Way Home owner review','--project',$project)
$condition = Join-Path $env:TEMP "twh-review-$([guid]::NewGuid()).json"
@{
  title = 'OnlyTheWayHomeOwnerReview'
  expression = "resource.name == 'projects/$project/databases/$db'"
} | ConvertTo-Json | Set-Content -LiteralPath $condition -Encoding ascii
Invoke-ReviewCommand 'gcloud.cmd' @('projects','add-iam-policy-binding',$project,"--member=serviceAccount:$sa",'--role=roles/datastore.user',"--condition-from-file=$condition")
Invoke-ReviewCommand 'gcloud.cmd' @('projects','get-iam-policy',$project,'--flatten=bindings[]',"--filter=bindings.members:serviceAccount:$sa",'--format=json')
```

Confirm that the effective grant on this identity applies exclusively to the named database, including inherited permissions. The Admin SDK bypasses Firestore rules. Never grant unconditioned database access, Editor or Owner to resolve a failed operation. Verify the review rules are active on `owner-review` and the default rules have not changed. See [Firestore database isolation and conditional IAM](https://firebase.google.com/docs/firestore/manage-databases) and [Hosting multisite configuration](https://firebase.google.com/docs/hosting/multisites).

## Scoped deployment after approval

Deploy only the named callable. The public invoker is necessary for customer test requests. The callable verifies owner authentication for the other operations. Check the runtime identity and instance limits before publishing the site.

```powershell
Invoke-ReviewCommand 'firebase.cmd' @('deploy','--only','functions:ownerreview','--config',$config,'--project',$project)
Invoke-ReviewCommand 'gcloud.cmd' @('functions','describe','ownerreview','--gen2',"--region=$region",'--project',$project,'--format=yaml(serviceConfig.serviceAccountEmail,serviceConfig.minInstanceCount,serviceConfig.maxInstanceCount,buildConfig.runtime)')
```

```powershell
Invoke-ReviewCommand 'npm.cmd' @('run','build:review')
if (!(Test-Path -LiteralPath 'dist-owner-review/admin/index.html')) { throw 'Review admin build missing' }
if (Test-Path -LiteralPath 'dist-owner-review/images/homepage/design-reference.png') { throw 'Unexpected reference file' }
Invoke-ReviewCommand 'firebase.cmd' @('deploy','--only','hosting','--config',$config,'--project',$project)
```

Do not run a bare deploy. On subsequent approval cycles reuse the provisioned resources and deploy rules only through the dedicated configuration. Never select `firebase.json` for owner review.

## First sign-in and checks

Open [the review site](https://thewayhome-f20bd-review.web.app/) and use **Admin Login** in the footer. If an authentication origin or API key restriction blocks the secondary domain, stop for separate approval. Keep the existing password account and UID.

In Advanced Options → Price Management → Standard Pricing save R400 before taking test requests. The new database starts empty. Verify the 50% default deposit and disabled VAT. Use the customer form, then confirm the TEST request and check availability, settlement and the TEST PDF. Verify both email attempts show capture only. Check the default database remains unchanged. Review Firestore usage and function costs during the test. For shutdown, obtain separate approval to disable just this site and callable and decide how long to retain review data.
