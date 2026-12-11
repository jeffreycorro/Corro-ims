# HR bot approval

A trusted bot can approve a payrun, a leave, or a request for disbursement on behalf of Jeffrey James M. Corro without a browser sign-in. The endpoint calls the same steps the screens use.

Live site: [https://corcondev-hr.netlify.app](https://corcondev-hr.netlify.app)

Do **not** put the bearer secret in this repo, in a prompt, or in a Netlify environment variable. No new Netlify env var is required.

## URL

```
POST https://corcondev-hr.netlify.app/.netlify/functions/hr-approve
```

## One-time setup

1. In the Supabase SQL editor for project `kfflyzprxcidmsdjhuej`, run `supabase/migrations/20261128000001_hr_bot_approve.sql`. A deploy does not run it, and it does not change payroll or leave rows.
2. Generate a long secret on your machine. Do not paste it into git.

```bash
openssl rand -hex 32
```

3. Hash it and insert only the hash.

```bash
node -e 'const c=require("crypto"); process.stdout.write(c.createHash("sha256").update(process.argv[1],"utf8").digest("hex"))' 'PASTE-THE-SECRET-HERE'
```

```sql
insert into public.hr_bot_secrets (id, secret_sha256, label)
values ('hr-bot', 'THE-64-CHAR-HEX-HASH', 'HR Bot');
```

4. Give the secret to the bot out of band. To rotate, insert a new hash (or replace the row) and update the bot. Old hashes still work until that row is deleted.

Until the table exists and holds a hash, every call is rejected.

## Auth

```
Authorization: Bearer <secret>
```

Anything without that header, or with the wrong secret, is **401**. A portal session cookie is not accepted. The function compares `SHA-256(secret)` to `hr_bot_secrets.secret_sha256`. The secret is not written to the audit table.

## Body

```json
{ "kind": "payrun", "id": "weekly|2026-11-19", "dryRun": false }
```

```json
{ "kind": "payrun", "id": "semi|2026-11-13", "dryRun": true }
```

```json
{ "kind": "leave", "id": "LRF2026-0207", "dryRun": true }
```

```json
{ "kind": "rfd", "id": "semi|2026-11-13", "dryRun": true }
```

```json
{ "kind": "rfd", "id": "RFD2026-001", "dryRun": false }
```

```json
{ "kind": "doc", "id": "COE2026 - 05", "dryRun": true }
```

`kind` is `payrun`, `leave`, `rfd`, `rfd-regenerate`, or `doc`. A payrun id is `weekly|YYYY-MM-DD` or `semi|YYYY-MM-DD` (the saved run id). Both weekly and semi-monthly use that same payrun call. A leave id is the LRF number or the document id. An RFD id is the payrun id (one request per run) or the control number (`RFD2026-001`). `rfd-regenerate` uses that same id. It re-renders the PDF of a request that is already Approved and replaces the stored file. It does not change the status, the amounts, the approver, or the approval time. A request that is not Approved is refused. `dryRun: true` renders in memory and does not store the file.

`dryRun: true` does not write the payrun, the leave, the request, or the PDF, and it does not change status. A payrun or RFD dry run returns the computed `steps`, `net`, `cash`, `bdo`, and `other` immediately and does **not** draw a PDF (`pdf: "skipped"`, `rendered: false`). Add `"render": true` to draw one in memory inside the request deadline. `approvedPdfUrl` stays null. For a leave it still fetches the signed scan and Jeffrey's e-signature and stamps them in memory, so a missing file fails the dry run. The call is still audited. A real leave approve returns the stored PDF URL.

A real payrun or RFD approval writes the approval, the e-signature, and the audit first, then returns at once with `pdf: "pending"` and `approvedPdfUrl: null`. It does not wait for Chromium. Netlify's sync edge returns an HTML 504 at about 30 seconds, and a synchronous pdf-lib fallback blocks the event loop, so the PDF is drawn by the background function `hr-approve-render-background` (up to 15 minutes). That function stores the file on the payrun or request (`pdf: "ready"`, `approvedPdfPath`) or records `pdf: "error"` and `pdfError`. A slow or failed draw does not roll back the approval.

To draw again, post the same bearer with `kind: "render"` and the same id (a payrun id queues a payrun; anything else queues the request). `kind: "rfd-regenerate"` queues the same draw for a request that is already Approved. The list response includes `pendingPdfs` for approvals whose file is still `pending` or `error`. The Approver tab shows the same note.

Payroll and RFD draws pass `requireChromium: true`. If the browser cannot start, the call throws the Chromium diagnostic instead of falling through to pdf-lib. The logo and ISO badge are each written once in the print CSS, not on every page.

hr-approve still has a 24 second request deadline and an 8 second abort on each Supabase call, so a stuck network request returns JSON (`request_timeout` or `upstream_timeout`) before the edge cutoff. Stage timings are `console.log` lines `HR approve stage …`. The Chromium path itself still caps launch at 15 seconds, setContent and pdf at 10 seconds, and the pack download at 15 seconds.

## List what waits (`kind: "list"`)

```json
{ "kind": "list" }
```

Read-only, same bearer secret. Nothing is written and no audit row is made. Answers:

- `items[]` of kind `payrun`: runs HR has **submitted** (Finalize / Approve waits for Jeffrey). Drafts and approved runs are left out. Each carries `label`, `from`, `to`, `submittedBy`, `submittedAt`, and, from the request HR filed at submit, `rfdNo`, `gross`, `ded`, `net`, `cash`, `bdo`, `other` and `people`.
- the Approver tab's own queue (`hrApprover.queueItems`): `leave`, `ca`, `contract`, `doc` and `rfd`, with `no`, `employee`, `detail`, `evaluator`, `when`; a leave adds `reason`, a request adds its money and `payrunId`; a `doc` or `contract` adds `series` and `approveAs: "doc"`.
- `botCanApprove` is false for `ca`, and for a `contract` that has an employee's signed scan to stamp (the portal's Approve stamps that scan). Everything else is approved here: a `doc` or `contract` with kind `doc`.
- A `pdf` link is passed on only when it opens without the HR sign-in.

## Options for a caller acting for Jeffrey elsewhere (the Corro connector)

- `"requireSubmitted": true` on a payrun refuses a run that is still a draft (409 `not_submitted`), so only HR's submitted runs are approved.
- A payrun answer (dry run or real) adds `people`, `acknowledged`, `openExceptionCount` and the first 40 `openExceptions` (`name`, `text`, `date`), so the exceptions the approve will acknowledge can be shown first.
- `"client": "<name>"` (60 characters, plain) is written into the audit row's `detail.client`. The row's `detail.key` is the id of the `hr_bot_secrets` row that matched, so each key's calls can be told apart.

## What a payrun call does

The same three Payroll Maker actions, in order, for the whole run (not a site filter on one screen):

1. **Submit**, when the run is still a draft (`payTransition`).
2. **Acknowledge exceptions** (`hrPaySheet.openExceptions`), the same ids the Acknowledge button writes.
3. **Finalize / Approve** (`payTransition` approve). This stays blocked while an exception is still open.

`approvedBy` and `submittedBy` are `Jeffrey James M. Corro`. The actor is an admin, so the Approver password is not involved and is not changed. Print gates on the screen are not changed. The PDF is `hrPaySheet.printHTML` of the same options Preview & print uses, including the approval stamp and Jeffrey's stored e-signature. It is stored in the private `hr-uploads` bucket. The response URL is a signed link that lasts 7 days. Calling again after approval does not approve a second time; it returns a fresh link.

A run with nobody on the clock is refused, same as Submit.

## What a leave call does

`hrApprover.approveItem`, the Approver tab's Approve:

- status becomes `Approved`
- `approvedBy` is Jeffrey James M. Corro
- Jeffrey's e-signature from Settings → HR e-signatures is stamped onto the employee-signed scan
- a scan stored as `/.netlify/functions/files?path=...` is read from the private Supabase bucket with the service role. The browser opens that path with a session cookie; the bot does not
- the stamped PDF is stored (Google Drive when that upload works, otherwise the same private bucket) and `Open the approved form` uses that link. The response `approvedPdfUrl` is that link

A leave that is not `For approval` is refused. One that is already approved is returned as it is.

## What an RFD call does

`hrApprover.approveItem` for kind `rfd`, the same Approver-tab Approve used for a leave that has no uploaded scan:

- the request must already be `For approval`. Submitting the payrun files it as a draft and keeps the figures in step if the run goes back to draft. Finalizing the payrun (on screen, or this endpoint with kind `payrun`) sets that same request to `For approval`. Approving the payrun does not approve the disbursement.
- status becomes `Approved`
- `approvedBy` is Jeffrey James M. Corro
- Jeffrey's e-signature is read from Settings (`meta/settings` in `docs`), the same document leave and payrun approval use, and drawn on the Request for Disbursement PDF (control number, period, gross, deductions, net, Cash, BDO, other banks, and each payee). The call returns 409 `missing_signature` only when that settings document has no signature
- that PDF is stored in the private `hr-uploads` bucket. `approvedPdfUrl` is a signed link that lasts 7 days

A request that is still `Draft` is refused. One that is already approved is returned as it is, with a fresh link. `dryRun: true` tries to build the PDF in memory and does not write it. If that render times out or fails, the dry run still returns 200 with `rendered: false`. A real approve or regenerate that times out returns 504 `pdf_timeout` and does not keep a new file.

Filing the request needs `rfds` in `hr_allowed_collections`. Run `supabase/migrations/20261129000001_hr_rfds.sql` in the SQL editor. A deploy does not run it. Until that insert exists, a real payrun approve that tries to file the request is rejected and the payrun is not saved.

## What a document call does (kind `doc`, 2026-12-08a)

COE, Notice to Explain, Disciplinary Memo, Company Memo and employment contracts wait for Jeffrey once HR issues them (register `approverStatus: "For approval"`). Notice of Decision, Written Warning, Written Reminder and plain memos do not: their forms have no Administrative Head or CEO line that can carry a picture. Documents issued before 2026-12-08a are not pulled into the queue and print as they did.

- `id` is the register entry id or the document number (`COE2026 - 05`, `coe2026-5`, `C.M. 2026 - 13`). Two live entries with one number → 409 `ambiguous`.
- The entry must be `For approval` (409 `not_waiting` otherwise). One already approved is returned with `already: true`.
- Jeffrey's e-signature (Settings, `signatory`) **and** Marian's (Settings, `admin`, Administrative Head, file named marian or admin-head) must both be in `meta/settings`, or 409 `missing_signature` names the missing one.
- `hrApprover.approveRecord` sets `approverStatus: "Approved"`, `pdfIncludesSignature`, `signatureStamp` (Jeffrey), `adminStamp` and `adminBy` (Marian), `approvedBy`, `approvedAt`, `approvedOn`. The register status (Issued, Acknowledged…) is not touched. Nothing is rendered: the portal draws both signatures on the form from then on.
- A contract with an employee's signed scan is refused (409 `needs_portal`): approve it in the Approver tab, which stamps the scan.
- `dryRun: true` checks all of this and writes nothing; it is still audited.

## Response

```json
{
  "item": "weekly|2026-11-19",
  "newStatus": "approved",
  "approvedAt": "2026-11-28 09:15",
  "approvedPdfUrl": "https://…",
  "kind": "payrun",
  "dryRun": false,
  "steps": ["submit", "acknowledge", "approve"],
  "already": false
}
```

Leave status is `Approved`. `approvedAt` is Asia/Manila wall time. A dry run has `approvedPdfUrl: null`.

## Audit

Each call inserts `hr_bot_audit`: approver `Jeffrey James M. Corro`, via `HR Bot`, the item id, and the time. Failed calls are logged too. The secret is not.

## curl

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"payrun","id":"weekly|2026-11-19","dryRun":true}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"payrun","id":"weekly|2026-11-19"}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"leave","id":"LRF2026-0207","dryRun":true}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"leave","id":"LRF2026-0204"}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"payrun","id":"semi|2026-11-13","dryRun":true}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"rfd","id":"semi|2026-11-13","dryRun":true}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"rfd","id":"RFD2026-001"}'
```

Regenerate the PDF already stored for an approved request. Run the dry run first, then the same call without `dryRun`. One call per control number:

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"rfd-regenerate","id":"RFD2026-001","dryRun":true}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"rfd-regenerate","id":"RFD2026-001"}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"rfd-regenerate","id":"RFD2026-002"}'
```

```bash
curl -sS -X POST 'https://corcondev-hr.netlify.app/.netlify/functions/hr-approve' \
  -H 'Content-Type: application/json' \
  -H "Authorization: Bearer ${HR_BOT_SECRET}" \
  -d '{"kind":"rfd-regenerate","id":"RFD2026-003"}'
```
