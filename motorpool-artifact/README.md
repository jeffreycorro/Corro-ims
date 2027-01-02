# CorConDev Motorpool artifact host

This folder is a **separate Netlify site** that hosts the existing Claude Motorpool single-file app behind a shim. It is **not** the public company portal (the Next.js app at the repo root).

**Proposed Netlify site name:** `corcondev-motorpool`  
**Default URL:** [https://corcondev-motorpool.netlify.app](https://corcondev-motorpool.netlify.app)

The company portal Motorpool tile deep-links here via `NEXT_PUBLIC_MOTORPOOL_PORTAL_URL` (same pattern as HR).

Do **not** rewrite, minify, or modernize the HTML artifact. Paste the Claude export as-is, then keep the shim tags.

## Operator steps

### 1. The Claude export lives here

`public/index.html` **is** the Claude Motorpool artifact HTML (title **Corcondev Motorpool**, Yard / Office / VRF). That file is the app. There is no parallel from-scratch Motorpool UI.

Claude source: `https://claude.ai/code/artifact/3a323463-eec0-433e-a6e4-d18dbfe5b0f1`

**If Jeffrey or Builder supplies a newer export**, put it in **one** of these places, then keep only `public/index.html`:

```
motorpool-artifact/public/index.html     ← publish directory (this is what Netlify serves)
motorpool-artifact/index.html            ← if it lands here, move it to public/index.html
```

`netlify.toml` publish directory is `public`. Do not change that unless the HTML is the only file you want at the folder root — even then, prefer moving the file into `public/` so shim / PWA / companion scripts stay next to it.

Do not drop a second app beside it. Do not commit a parallel Motorpool UI.

### Redeploy when the artifact HTML is updated

1. Replace `motorpool-artifact/public/index.html` with the new Claude export (or move `motorpool-artifact/index.html` there).
2. Keep the shim + PWA tags **first** in `<head>` (see step 2). Do not rewrite, minify, or restyle the rest of the file.
3. Commit and push to the branch that the `corcondev-motorpool` Netlify site tracks (usually `main` after merge).
4. Netlify rebuilds the **separate** site (base directory `motorpool-artifact`, publish `public`). Replacing the HTML and pushing **is** the app redeploy — there is no SPA build step.
5. Confirm the live title is still **Corcondev Motorpool** and that Yard / Office / VRF still render. If you added a new companion script, add its `<script>` tag only in the host wrapper, not by editing artifact logic.

### Menu and phone screens

One line per job, its pages as tabs above the page. `YARD` and `OFFICE` in `public/index.html` still list every page (name, icon, count); `YARD_MENU` and `OFFICE_MENU` group them. A page left out of the groups gets its own line.

Up to 900 px wide the page works like an app: `#phoneTabs` at the bottom (`PHONE_TABS`), and `.rail` becomes the sheet behind Menu, where Refresh and Sign out are too.

- The phone rules are `@media screen`, never plain `max-width`: paper is narrower than 900 px, so plain rules change the printed forms.
- Back: `navTrack` notes every step, in `S.hist` and in the browser's history, so "‹ Back" and the phone's own back swipe do the same. A swipe first closes an open pop-up or the menu.
- `cardTable(t)` turns a table's rows into cards on a phone. Call it on a new table, and again after redrawing its rows.
- "✕ Close" on a pop-up is `.modal::before`. A tap on it lands on `.modal`, so a new pop-up must close when `e.target===m`.
- An iPhone cannot use an SVG as the home screen icon, so `icon-180.png` is separate.
- `sw.js` serves `pwa.css` and `manifest.json` from its cache: raise `CACHE` when either changes.

### Opening the workbook

The first load is one call, `{"op":"boot"}` (`netlify/lib/boot-pack.js`), which `claude-shim.js` sends before the page has finished arriving. It was about 65 calls, one for each list and month, and took some 20 seconds from Cebu: the functions run in Ohio and the database is in Mumbai.

- A list that `loadAll` needs goes in `WANTED` there, or it costs a trip of its own again. `tests/boot-pack.test.js` checks that the pack equals the single reads.
- Without a pack (`null`) the page reads list by list as before. That happens when the records table is empty or its pages do not fit together.
- The answer is zipped by the function, because a function may send 6 MB at most.
- `healLoaded` (numbering and repairs) runs after the first screen, and draws the page again only if it changed something. Do not put it back in front.
- Static files are `no-cache`, not `no-store`: the phone keeps them and asks each time if they changed.

### 2. Keep the shim tags (one-step wrap)

Inside `<head>` of that real `index.html`, **before any other scripts**, keep:

```html
<script src="/claude-shim.js"></script>
<link rel="manifest" href="/manifest.json">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icon-180.png">
<link rel="stylesheet" href="/pwa.css">
<script src="/pwa.js"></script>
```

`window.claude.use(name)` is implemented by `public/claude-shim.js` and must load first. Do not rewrite the rest of the artifact. The shim then loads `motorpool-host.js`, which silently no-ops `prompt` / `confirm` / `alert` / `print` (the host cannot rely on those). `pwa.js` / `pwa.css` only add iOS Home Screen tags and a scoped mobile overlay.

### 3. Apply the SQL migration

In the Supabase SQL editor for the project this site will use, run:

`supabase/migrations/20260913000001_motorpool_docs.sql` (and `20260914000001_motorpool_builds.sql` if that first file was already applied).

That creates `motorpool_docs`, `motorpool_locks`, `motorpool_allowed_collections`, RLS (no anonymous reads), and `acquire_motorpool_doc_lock`. Tables are separate from the HR artifact so one Supabase project can host both.

Timestamps are `timestamptz` (UTC). Display in **Asia/Manila**.

Collections the artifact writes: `master`, `ledger`, `ops`, `reserves`, `fuel`, `photos`, `config`, and `builds` (the host registers `{build, seq}` for the page `BUILD` so the newer-version banner never shows blank labels).

Document paths (from the build brief — do not invent others):

| Path | Holds |
| --- | --- |
| `master/vehicles` | `{rows:[unit]}` |
| `master/parts` `master/items` `master/worktypes` | Catalogs |
| `master/suppliers` `master/projects` `master/drivers` | Lookups |
| `fuel/purchases` `fuel/withdrawals` | Bulk / drum |
| `ledger/<YYYY-MM>` `ledger/index` | VRF lines |
| `ops/mechanic` `ops/tasks` `ops/breakdowns` `ops/papers` `ops/photoindex` | Workshop, tasks, papers |
| `reserves/<YYYY>` `reserves/index` | Reserves |
| `photos/<key>` | `{kind:"photo"| "link", …}` |
| `config/app` | Full-field writes: `nextVrf`, `pass` (hash only), `fuel`, `varianceTol`, `nextReserve`, `driveFolder` |
| `config/counter` `config/rsvcounter` | Short-lease number allocation |
| `builds/<BUILD>` | `{build, seq}` — host writes once per BUILD so the newer-version banner can compare real labels |

Reads come back **frozen**. Thaw before mutate (`JSON.parse(JSON.stringify(v))`). A partial write to `config/app` erases the other fields.

There is **no production ledger** in this repo. Restore live data **inside the artifact** (or a future Settings restore). Never commit a dump or invent pesos.

### 4. Create a SEPARATE Netlify site

1. New site from this GitHub repo.
2. **Base directory:** `motorpool-artifact` (not the repo root).
3. Publish directory: `public` (already in `netlify.toml`).
4. Node 20 (already in `netlify.toml`).
5. Suggested site name: `corcondev-motorpool`.
6. Do not attach this folder to the company portal site.

### 5. Environment variables

Site settings → Environment variables. Copy `.env.example`.

| Variable | Where | Purpose |
| --- | --- | --- |
| `SUPABASE_URL` | Functions | Same Supabase project as the company portal |
| `SUPABASE_ANON_KEY` | Functions | Anon key for staff email/password (and portal handoff JWT). Never the service role. |
| `SUPABASE_SERVICE_ROLE` | Functions **only** | Data plane + server-side profile lookup. Never put this in the shim or `index.html`. |
| `MOTORPOOL_SESSION_SECRET` | Functions, optional | HMAC key for the httpOnly session cookie. If unset, `MOTORPOOL_GATE_SECRET` or a hash of `SUPABASE_SERVICE_ROLE` is used. |
| `MOTORPOOL_GATE_SECRET` | Functions, **deprecated** | No longer a login password. Kept only as a fallback cookie HMAC key. Ignored as a door unless `MOTORPOOL_GATE_REQUIRED=true`. |
| `MOTORPOOL_GATE_REQUIRED` | Functions, optional | Default **off**. Set `true` only if you still want the old shared-password wall as an extra method. |
| `MOTORPOOL_GATE_PASSWORD` | Functions, optional | Shared password used only when `MOTORPOOL_GATE_REQUIRED=true`. |
| `SUPABASE_AUTH_ENABLED` | Functions, optional | Default **on** when URL + anon key are set. Set `false` only to disable Auth. |
| `MOTORPOOL_OPEN_YARD` | Functions, optional | Local / demo only. When `true`, the yard stays open even if Auth is configured. Leave unset on production. |
| `MOTORPOOL_OFFICE_PASS_HASH` | Functions, optional | SHA-256 **hex** of the office pass (64 lowercase hex chars). Never put the plaintext here. Generate locally: `printf '%s' 'your-pass' \| openssl dgst -sha256` |
| `MOTORPOOL_CANCEL_APPROVERS` | Functions, optional | Comma-separated emails/names allowed to approve or reject VRF cancellation requests (admins and the Office passcode also count). |
| `MOTORPOOL_ALLOW_CANCEL_WITHOUT_APPROVAL` | Functions, repair only | `on` lets the functions write a Cancelled VRF/line with no approved request. Leave unset. SQL: `set local motorpool.allow_cancel_without_approval = 'on';` |
| `APPROVE_VRF_SECRET` (or `MOTORPOOL_APPROVE_SECRET`) | Functions **only** | Shared secret for `/.netlify/functions/approve-vrf`. Noah/Builder send it instead of the Office passcode. Never commit the value. See **Gated approve-vrf API** below. |
| `ANTHROPIC_API_KEY` | Functions **only** | Enables Ask the log (`claude.use("sample")`). Never put this in the shim or `index.html`. |
| `ANTHROPIC_MODEL` | Functions, optional | Override the default model (`claude-sonnet-4-5`). |
| `OPENAI_API_KEY` | Functions **only** | Enables Ask the log hold-to-talk (`claude.use("transcribe")`). Never commit the key. Without it, the mic falls back to the browser Web Speech API. |
| `OPENAI_TRANSCRIBE_MODEL` | Functions, optional | Override the first transcription model (default chain `gpt-transcribe` → `gpt-4o-transcribe` → `whisper-1`). |
| `ELEVENLABS_API_KEY` | Functions **only** | Enables Ask the log readback (`claude.use("tts")`). Never commit the key. |
| `ELEVENLABS_VOICE_ID` | Functions, optional | Override the default ElevenLabs voice. Code default is **Sarah** (`EXAVITQu4vr4xnSDxMaL`) — warmer conversational readback. Previous default was Rachel `21m00Tcm4TlvDq8ikWAM`. |
| `ELEVENLABS_MODEL_ID` | Functions, optional | Override the TTS model (default `eleven_multilingual_v2` for English / Filipino / Cebuano). For snappier English-only replies: `eleven_turbo_v2_5`. |
| `ELEVENLABS_STABILITY` / `ELEVENLABS_SIMILARITY` | Functions, optional | 0–1 conversational tuning (defaults `0.42` / `0.82`). |

The artifact also stores an office hash on `config/app.pass` after the owner sets it in-app. That field is a hash. **Never write the office pass into code, docs, tests, comments, or chat.**

Without `SUPABASE_URL` / `SUPABASE_ANON_KEY` the artifact still opens (open yard / local store — `#dbBadge` shows `local`). When those Auth keys **are** set, the yard is closed unless `MOTORPOOL_OPEN_YARD=true`.

**How to set env on Netlify (Motorpool site `corcondev-motorpool`):**

1. Site configuration → Environment variables.
2. Add `ANTHROPIC_API_KEY` (Ask the log), `ELEVENLABS_API_KEY` (read-aloud), and `OPENAI_API_KEY` (hold-to-talk). Optional: `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID`.
3. Scope them to **Production** (and Local if you use `netlify dev`). Same values as in `.env.example` — never commit real keys.
4. Trigger a **redeploy** after changing keys so functions reload the env.
5. Confirm `GET /.netlify/functions/auth` shows `capabilities.sample: true`, `capabilities.tts: true`, and `capabilities.transcribe: true` (and `open: false` once Auth keys are set). `/.netlify/functions/sample`, `/tts`, and `/transcribe` must exist (not 404).

Without `ANTHROPIC_API_KEY` the shim still resolves `sample` to `null` and Ask the log shows “The assistant is not available in this view.” Without `ELEVENLABS_API_KEY`, `tts` is `null` and the page falls back to the device’s Web Speech voices. Without `OPENAI_API_KEY`, hold-to-talk still works via the browser speech recognizer.

### Gated approve-vrf API (Noah / Builder after Jeffrey yes)

`POST /.netlify/functions/approve-vrf` does **one** thing: approve a single named pending VRF (hold status **Requested** — waiting for approval) so it posts to the ledger with `vstatus: Open`, the same write as Office → Approvals → Approve. It does not list, reject, edit amounts, or mint a new number. Uniqueness remint from PR #54 still runs if that hold collides with an already-posted VRF.

This endpoint does **not** use the Office passcode or a browser session cookie. The env secret replaces the Office pass for this one action only.

**Jeffrey — set the secret on Netlify `corcondev-motorpool`, then redeploy:**

1. Site configuration → Environment variables.
2. Add `APPROVE_VRF_SECRET` (or `MOTORPOOL_APPROVE_SECRET`). Scope **Functions** / Production. Generate a long random string locally — do not paste it into git, chat, or the artifact.
3. Trigger a **redeploy** so the function reloads the env.
4. After Jeffrey’s per-VRF **yes**, Builder/Noah call the endpoint with that secret + the VRF number only.

**Example curl**

```bash
curl -sS -X POST 'https://corcondev-motorpool.netlify.app/.netlify/functions/approve-vrf' \
  -H 'Authorization: Bearer '"$APPROVE_VRF_SECRET" \
  -H 'Content-Type: application/json' \
  -d '{"vrf":"5812","approvedBy":"Jeffrey James M. Corro","approverNote":"jeffrey-yes via Noah"}'
```

`X-Approve-Secret: …` is accepted instead of `Authorization`. Body may use `"vrfNumber": 5812` or `"vrf":"RSV-12"` (reserve-number form). Wrong or missing secret → `401`. Missing VRF → `404`. Already posted or ambiguous duplicate → `409`. The function never logs the secret.

**Builder / Noah call pattern (after Jeffrey or Carmel says yes):** do not open a remote browser and do not type the Office pass. POST `{ "vrf": "<held number>", "approvedBy": "Jeffrey James M. Corro" }` with the secret. `approvedBy` is required. `Carmel` is the other allowed name. Aliases such as `Jeffrey` are stored as `Jeffrey James M. Corro`. A bare `"api"` is rejected. `approvedVia` and `via` are `"api"`, and `approvedAt` is a timestamp. Optional `approverNote` is stored on the reserve. Full notes: [`docs/approve-vrf-api.md`](docs/approve-vrf-api.md).

### 6. Access control

**App-level login (required when Auth is configured):** `/.netlify/functions/auth` accepts the company-portal Supabase email/password, or a short-lived `access_token` from the portal Motorpool deeplink (URL hash only). It then checks `profiles` and issues an httpOnly cookie. `/.netlify/functions/db`, `sample`, `transcribe`, `tts`, and `office` return 401 without that cookie. The service role key, Anthropic key, OpenAI key, and ElevenLabs key never leave Netlify Functions.

**One staff password.** Motorpool uses the same Supabase email + password as [https://corcondev-portal.netlify.app](https://corcondev-portal.netlify.app). There is no separate Motorpool site password in the default flow. After login, an httpOnly cookie keeps the PWA signed in (7 days, or until Sign out).

**Who can enter.** After Auth succeeds, the function reads `public.profiles` (same table as the portal). Only `role = admin` or `department = motorpool` receive a session. Other department logins get 403 — they can use the company portal, not this Motorpool site. Portal departments are `admin`, `technical`, `finance`, `procurement`, `motorpool`, `safety`, `site`, `hr`. Roles are `staff`, `dept_lead`, `hr`, `admin`. There is no operations department.

**One sign-in with the main portal (corcondev-materials):** its Motorpool tile opens this site with `#ticket=…`, which works once, for one minute. `lib/site-ticket.js` asks the main portal whose it is. An account here that may enter is used; otherwise the main portal's `mp` role gives a session in the person's own name (`method: "portal"`). See corro-portal `docs/notes/corro-one-sign-in.md`.

**Portal handoff (`/app/motorpool`):** The company portal is a different Netlify host, so the Supabase cookie is not shared. If the staff member is already signed in on the portal, the Motorpool CTA reads the browser session and navigates to `https://corcondev-motorpool.netlify.app/#access_token=…`. The hash is not sent to Netlify request logs. The shim posts that JWT to `auth`, then `history.replaceState` strips the hash. If handoff fails, the same email + password form works — there is no second gate password.

**Open yard (local / demo only):** If `SUPABASE_URL` and `SUPABASE_ANON_KEY` are unset, or `MOTORPOOL_OPEN_YARD=true`, the yard stays open. Do not set `MOTORPOOL_OPEN_YARD` on production (`corcondev-motorpool`).

**Office soft gate (separate):** hashed pass in the artifact (`config/app.pass`) and/or `MOTORPOOL_OFFICE_PASS_HASH` on the host (`/.netlify/functions/office` accepts a hash only — plaintext is rejected). This is the figures-zone pass, not staff login.

**Approve-vrf API (separate, secret only):** `/.netlify/functions/approve-vrf` does **not** use the staff cookie or the Office passcode. After Jeffrey’s per-VRF yes, Builder/Noah POST the VRF number plus `APPROVE_VRF_SECRET`. See the section below.

**Deprecated shared gate:** `MOTORPOOL_GATE_SECRET` is not a staff password anymore. Leave `MOTORPOOL_GATE_REQUIRED` unset. Only set `MOTORPOOL_GATE_REQUIRED=true` if you deliberately want the old shared-password method as an extra wall.

**Netlify visitor password / Identity (optional extra, not the staff login):** Site configuration → Access & security → Visitor access → **Password protection**.

### 7. Turn off Deploy Previews

This site must **not** be a casual public crawl target.

`netlify.toml` skips deploy-preview and branch-deploy builds via `ignore = "exit 0"`. Also do this in the UI:

1. Project configuration → Build & deploy → Continuous Deployment → Branches and deploy contexts
2. **Disable Deploy Previews**
3. Do not publish branch deploys

Privacy headers (`X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`) are set for `/*`. `public/robots.txt` disallows all crawlers.

### 8. Company portal deeplink

On the **company portal** Netlify site (repo root):

```bash
NEXT_PUBLIC_MOTORPOOL_PORTAL_URL=https://corcondev-motorpool.netlify.app
```

If unset, the Motorpool department tile uses that same default. When staff are already signed in on the portal, that tile hands off `#access_token=…` the same way the HR tile does.

## Drive folder convention

Scans live in Drive, one subfolder per unit, named `CODE<tab>DESCRIPTION<tab>PLATE`. Backhoes sit one level deeper under `BACKHOE`. Filenames loosely follow `CODE-PLATE-DOCTYPE YEAR.pdf`. The unit folders are the source of truth.

Suggested root (share with the service account when Drive is wired):

```
Motorpool/
  Fleet 201/
    {CODE}<tab>{DESCRIPTION}<tab>{PLATE}/
  VRF/
  Workshop/
  Fuel/
  Store/
```

Each unit record stores its Drive folder link. This host stores photos in `photos/*` (photo data or link) the same way the artifact already does.

## What the shim provides

`window.claude.use(name)` returns a Promise **synchronously**.

| Capability | Behavior |
| --- | --- |
| `db` | `doc(path).get/set/delete/acquire` and `collection(name).get` / `onSnapshot`. Path: `collection/id`. |
| `downloads` | `save({ filename, data })` for standalone VRF HTML (the artifact does not rely on `window.print` in the host). |
| `sample` | Anthropic-backed `sample(prompt, { modelTier, onText, tools, signal })` → `{ text, truncated? }`, plus `sample.json` and `sample.limits`. `null` until `ANTHROPIC_API_KEY` is set. Yard Ask the log has no Office peso figures — the artifact already scopes that. |
| `transcribe` | OpenAI-backed `transcribe({ audio, mimeType })` → `{ text }`. Hold-to-talk on Ask the log uses this when granted (`motorpool-ask-voice.js`). `null` until `OPENAI_API_KEY` is set. |
| `tts` | ElevenLabs-backed `tts(text)` → `{ audioBase64, mimeType }`. The artifact’s existing `speak` / `utter` / `voiceOut` hooks use this when granted (`motorpool-tts.js`). `null` until `ELEVENLABS_API_KEY` is set. |
| anything else | `null` |

If functions are unreachable, the artifact keeps its local store.

## Rule tests (not a rewrite)

`tests/lib/rules.js` copies a few **artifact** rules so we can test them without opening the 400KB HTML. Those files are not served.

- frozen reads → thaw before mutate
- `isFuel` requires `^\s*fuel\s*[—–-]`
- plant papers: code `BH-` / `RR-` or blank / `NA` plate → deed only; exclude sold / AV / Equipment n
- variance >10% → Flagged notice, not a block

Do not treat those files as a second Motorpool UI.

## Open decisions (do not invent an owner choice)

The artifact already exposes these as settings. Defaults stay until the owner decides:

- Meter reading hard stop on fuel
- Yard fuel monitoring tab
- JO “For verification” in the VRF work-ref dropdown
- Three spelling judgement calls (DELO 18L vs 1L, Emission Testing Center vs JVP, 315 Auto Parts Branch vs Branch 2)

## Fuel tank ledger (2027-01-02 a)

Office → Fuel figures → **Fuel tank ledger** is the drum stock book (purchases, withdrawals, FIFO, running litres, CSV). Apply `supabase/migrations/20270102000001_motorpool_fuel_ledger.sql` **before** deploy. Import and WS backfill are manual: see [`docs/fuel-ledger.md`](docs/fuel-ledger.md).

## Local checks

```bash
cd motorpool-artifact
node --test
```

Functions need Netlify (`npx netlify dev --dir .`) plus the env vars above. Without them, `npx serve public` still opens the artifact (local store).

## Verify after deploy (corcondev-motorpool)

After this folder merges to the branch the **separate** Motorpool Netlify site tracks (usually `main`):

1. Confirm the live Ask / footer BUILD is **2026-09-29 c** (hard refresh if a service worker or tab still shows `2026-09-29 b`). The page registers `builds/2026-09-29 c` on load so the newer-version banner can name this publish.
2. **Job order and Tasks proof:** open a job order and a task. Each proof section has **Attach from this device** (photo or video from the phone gallery or computer) and the existing link field. A chosen photo shows in the proof strip. A short video plays there. **Attach proof** / **Attach the link** still saves a pasted https URL. A video over 3 MB asks for a link instead of failing silently.
3. **New VRF:** the only primary action is **Send for approval**. There is no **Post VRF** button. A purchase total strictly under ₱1,000 is approved immediately (same posted state as an office approval: status Approved, lines on the ledger, liquidate available) and does not sit in Office → Approvals. ₱1,000 and above still wait for the office. The approver name on an auto-approved VRF is **CEO policy**, not the remote approve-vrf API.
4. After deploy, open Office → Approvals. If a pending VRF still shows **58528** beside an already-posted 58528, refresh once — boot remints the pending hold to the next free number and leaves the posted ledger row untouched.
5. **New VRF → Vehicle code:** type a unit that has an assigned site. Project fills as a default. Change the project to another code — it must stay editable and keep the override. Clearing the project to type a different one must not snap back to the unit site.
6. **New VRF fuel line:** pick `Fuel — Diesel` and a station/supplier (not FUEL RESERVE). Send for approval — the reserve log chip should read **Fuel Purchase**, not **Fuel Reserve**. FUEL RESERVE is labelled *drum dispense (not a purchase)* and sits after the real suppliers.
7. **Fuel tab:** two cards — **Fuel Reserve — dispense from the drums** and **Fuel Purchase — record a bulk delivery**.
8. **VRF log:** newest form at the top (date, then VRF number). Subtitle is **Newest first**. A VRF of ₱1,000 or more sent for approval appears immediately as **Requested — FOR APPROVAL**. A VRF under ₱1,000 appears as **Open — awaiting liquidation** and prints **APPROVED**. Opening it shows the attached photos. **Print / save as PDF** (and the log-row Print button) works with that VRF number before Jeffrey approves a queued one. The printed form has a diagonal **FOR APPROVAL** watermark on every page until it is approved; after office approval / auto-approval under ₱1,000 / Open / posted the watermark is **APPROVED**.
9. **approve-vrf API:** after `APPROVE_VRF_SECRET` is set and the site is redeployed, a wrong secret must `401` and a missing VRF must `404`. Do not put the real secret in the repo.
10. **Odometer:** on New VRF, type a meter reading and send for approval. Open, print, and the VRF log for that number show the same reading. A second VRF keeps its own reading.
11. **Liquidate:** an approved VRF that is still open (including an approved hold such as 5795 that never landed in the ledger) shows **Liquidate** on the log row and in the VRF sheet. **Liquidate and close** writes that same VRF number into the monthly ledger when it is missing, then closes it at the amounts on the form. The toast “VRF 5795 is not on the ledger yet, so it cannot be liquidated” must not appear. A Requested / FOR APPROVAL VRF does not liquidate. A closed VRF does not gain a new liquidate path.
12. **Not bought / cancel after approval:** on an approved open VRF (for example 5830 at ₱5,070, or a new VRF under ₱1,000 that auto-approved), open Liquidate, mark every line **Not bought**, and **Close as not bought**. The log total becomes ₱0.00 and the status is **Not bought**. Or use **Cancel VRF** / **Cancel — purchase did not go through** without editing lines: the total becomes ₱0.00 and the status is **Cancelled**. A partial **Not bought** still liquidates the lines that were bought. Print shows ₱0.00 on the lines that were not bought. Hard-refresh `corcondev-motorpool` so BUILD reads **2026-09-29 c** before checking.
13. **Edit a VRF header:** on the VRF log, Open, Liquidate, and a Liquidated row, **Edit** changes vehicle, project, date, odometer, requested by, purpose, and job type. Amounts and approval stay. The correction is listed on the VRF and on the print. Saving one VRF must not change another. If the log says a number is on more than one reserve, do not guess — separate them before saving.
14. **Prepared/Purchased By:** on New VRF, attach an e-signature JPEG (filename sophie, batas, prepared, or purchased) and leave **Apply on this VRF** checked. The printed form shows that signature in the Prepared/Purchased By slot only.
15. **Suppliers:** on New VRF, open a line’s Supplier dropdown. The last choice is **+ Add new supplier…**. Add a name. It is selected on that line and appears on the other lines and on Fuel → bulk delivery. Adding the same name again (any capitalisation, or with a comma) selects the one already on the list. **FUEL RESERVE** and **MOTORPOOL INVENTORY** stay the built-in choices. Office → Data health → **Manage suppliers** can rename or remove a typo; an old VRF line keeps the name it was saved with.
16. **Approve speed:** Office → Approvals → Review → Approve shows **Approving…** on the button and on the waiting row, then returns without a long pause. A failed save puts the row back and says nothing was saved. Under ₱1,000 still auto-approves as **CEO policy**. ₱1,000 and above still wait for Jeffrey.
17. **Approvals pictures:** Office → Approvals lists waiting VRFs with a photo count only. Review shows the VRF, the total, and **Approve** / **Reject** before any picture loads. Pictures stay as placeholders and fill in as small thumbnails when you scroll to them. Tap a picture for the full size. A video says **tap to play** and does not start until you tap. Print still waits for the pictures, and only after you press Print.
18. **Duplicate VRFs:** Sending the same unit, date, odometer, total and job again asks before it creates another number. A second click on Send does not mint a second VRF. Approve does not invent a new number if that VRF is already on the ledger. On the VRF log, **Duplicate of…** marks a copy: it leaves Open — awaiting liquidation, the amount becomes ₱0.00, and the note names the VRF to keep. The record stays. Files that are not already on the kept VRF are copied across. For 5855 / 5872 / 5901, keep **5855** unless the paper form says otherwise — it is the earliest number.

HR and Materials are out of scope.

## Install on iPhone

Add from **Safari** only.

1. Open [https://corcondev-motorpool.netlify.app](https://corcondev-motorpool.netlify.app) in Safari.
2. Sign in with the company portal email and password (or accept the portal handoff).
3. Tap **Share** → **Add to Home Screen**.
4. Keep the name **Motorpool** and tap **Add**.

The optional service worker caches icons and `pwa.css` only. It does **not** cache `index.html`, `claude-shim.js`, `motorpool-host.js`, `motorpool-tts.js`, `motorpool-ask-voice.js`, `motorpool-ask-attach.js`, `motorpool-ask-leave.js`, or `/.netlify/functions/*`.

## Files

```
motorpool-artifact/
  netlify.toml               ← publish = public
  public/index.html          ← Claude export + shim tags (the app)
  public/claude-shim.js
  public/motorpool-host.js   ← blocks prompt/confirm/alert/print; registers builds/
  public/pwa.js
  public/pwa.css
  public/print-brand.js     ← logo, ISO 9001:2015 badge (QAS Cert. PH1504), form numbers and control footer for
                               every printed form: VRF R58, fuel withdrawal slip R59, inventory withdrawal R94,
                               receiving R95, fuel receiving R96 (Rev. 1.0, effective 07 Dec 2026; build 2026-12-07 c)
  public/motorpool-tts.js    ← ElevenLabs readback; Stop talking cuts playback (loaded by the shim)
  public/motorpool-ask-voice.js ← hold-to-talk STT (loaded by the shim)
  public/motorpool-ask-attach.js ← Ask photo/file attach (loaded by the shim)
  public/motorpool-ask-leave.js ← HR leave lookup client for admin/HR (loaded by the shim)
  netlify/functions/         ← auth, db, office, approve-vrf, sample, transcribe, tts, hr-leave
  netlify/lib/               ← session, mp-access, capabilities, approve-from-hold, Anthropic, ElevenLabs
  docs/approve-vrf-api.md    ← Jeffrey env + curl + Noah/Builder call pattern
  supabase/migrations/
  tests/                     ← auth, approve-vrf, thaw, isFuel, papers, variance, host
  tests/lib/                 ← rule copies only — not a second UI
```

## Owner data import (still needed)

The artifact can run on a local store. Production still needs the owner to restore:

- Full ~89-unit 201 (plates, papers, Drive folders)
- Live VRF ledger (real pesos — not invented here)
- Workshop / task history
- Store stock
- Fuel fill history
- Project / supplier / driver masters
- Source-sheet repairs already described in the brief (day/month swap, isFuel dash)

## Names of people are picked, not typed (31 Dec 2026)

- `netlify/functions/staff.js` gives names, employee numbers and positions of active people from HR's 201 list, only to a person signed in by name.
- `Requesters.withStaff` puts that list over `config/requesters`. The stored list now matters only for outside companies, departments and old spellings. If HR's list does not answer, the stored roster is used as before.
- `staffBox(current, {outsider})` is the dropdown, `meBox(kept)` the locked "your name", `approverBox()` the approver list of `approvers.js`.
