# Key-gated VRF API

Create a Motorpool VRF, and edit one that is still **Requested**, without a portal session. For the `corcondev-motorpool` Netlify site only (base directory `motorpool-artifact`).

This does not approve, liquidate, cancel, or print. Fuel print rules (`FuelAudit.mayPrint`), the variance print gate, and the 50% gate are unchanged. Purchases under ₱1,000 stay **Requested** here. The portal form is what auto-approves those.

Numbering is `motorpool_issue_record`, the same Postgres function the New VRF form calls. The API does not pick a VRF number.

## Set the key

The function stores a SHA-256 hash, not the key.

```bash
openssl rand -hex 32
printf %s 'YOUR_VRF_API_KEY' | sha256sum
```

`printf %s` does not add a newline. The hash is the 64 hex characters before the space.

1. Open the **corcondev-motorpool** Netlify site.
2. Site configuration → Environment variables.
3. Add **`VRF_API_KEY_SHA256`** with that hash. Scope it to Functions.
4. Trigger a **redeploy** so `vrf-api` reloads the env.

Do not commit the key or the hash. If `VRF_API_KEY_SHA256` is missing or not 64 hex characters, every call returns `503` (`not_configured`).

## Auth

```
Authorization: Bearer YOUR_VRF_API_KEY
```

The function hashes the token and compares it to `VRF_API_KEY_SHA256` in constant time. A missing or wrong key is `401`. The key is not written to logs or response bodies.

There is a per-IP limit of 60 requests a minute (`429`, `rate_limited`).

## Endpoint

`/.netlify/functions/vrf-api`

| Action | Method | Body or query |
| --- | --- | --- |
| `create` | POST | JSON |
| `update` | POST | JSON |
| `get` | GET or POST | `vrf` or `reserve` |
| `list` | GET or POST | optional `limit` (default 50, max 100) |

`list` returns reserves whose status is **Requested**, and only the fields needed to edit them. `get` returns that same shape for one VRF, including one that can no longer be edited (`editable: false`).

## Create

Same checks as New VRF → Send for approval: a unit, a job type, one requester (not `MOTORPOOL DEPT.`), and at least one line with a category and a quantity or price whose total is more than zero. Fuel lines are stored in liters the same way the form stores them.

The number is assigned only if the row is saved. Send `submissionId` again to get the VRF that was already created for that id (`already: true`) instead of a second number.

`createdVia` is `api`. `source` is `api` unless the body names a portal source (`Motor Pool`, `PSRF`, or `LRF`), which is stored the same way the form stores it. `requestedBy` is required.

### Example

```json
{
  "action": "create",
  "date": "2026-12-02",
  "veh": "DT-09",
  "project": "Yard",
  "work": "REP",
  "purpose": "replace belt",
  "odo": "2200",
  "requestedBy": "Example Requester",
  "lines": [
    {
      "cat": "Belt",
      "item": "Fan belt",
      "supplier": "Example Parts",
      "qty": 1,
      "unit": "pc",
      "price": 1500,
      "work": "REP"
    }
  ]
}
```

Optional: `requestedByEmpNo`, `source`, `sourceNo`, `driver`, `gauge`, `receipt`, `jo`, `needBy`, `submissionId`.

Ignored on create, even if present: `status`, `vrfNo`, `no`, `approvedBy`, `approvedAt`, `approvedBudget`, `approvedVia`, `approverNote`, `decisionNote`, `liquidatedAt`, `actual`, `printedAt`, `mayPrint`, `cancelledAt`, `cancelledBy`, `cancelOutcome`.

### curl

```bash
curl -sS -X POST 'https://corcondev-motorpool.netlify.app/.netlify/functions/vrf-api' \
  -H 'Authorization: Bearer YOUR_VRF_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{"action":"create","date":"2026-12-02","veh":"DT-09","work":"REP","purpose":"replace belt","odo":"2200","requestedBy":"Example Requester","lines":[{"cat":"Belt","item":"Fan belt","qty":1,"unit":"pc","price":1500,"work":"REP"}]}'
```

Success (`200`):

```json
{
  "ok": true,
  "vrf": "6123",
  "reserve": "109",
  "status": "Requested",
  "updatedAt": "2026-12-02T08:00:00.000Z",
  "rev": 0,
  "editable": true,
  "createdVia": "api",
  "already": false,
  "record": {
    "no": "109",
    "vrfNo": "6123",
    "status": "Requested",
    "requestedBy": "Example Requester",
    "createdVia": "api",
    "source": "api",
    "budget": 1500
  }
}
```

`record` is the editable slice. It does not include approval, liquidation, or print fields.

## Update

Allowed only while the reserve is still **Requested** (also `Pending`, `Draft`, `For approval`, `Sent for approval`, or `Held`).

`409` `not_editable` for **Approved**, **Liquidated**, **Cancelled**, or **Not bought**, and for any other status that is no longer pre-approval (`Open`, `Closed`, `Flagged`, and the rest).

Send `updatedAt` or `rev` from `get` or `list`. If either does not match the stored row, the write is `409` `conflict` and the row is left as it was.

`by` is required (the person making the edit). Each changed field appends an audit note `{ at, by, field, from, to, note, via: "api" }` on `record.audit`, the same shape as a portal edit.

Amounts change by sending `lines`. A bare `budget` is ignored. `status` and the approval, liquidation, and print keys listed under create are ignored and reported in `ignored`.

### Example

```json
{
  "action": "update",
  "vrf": "6123",
  "updatedAt": "2026-12-02T08:00:00.000Z",
  "by": "Example Editor",
  "purpose": "replace the fan belt",
  "lines": [
    {
      "cat": "Belt",
      "item": "Fan belt",
      "supplier": "Example Parts",
      "qty": 2,
      "unit": "pc",
      "price": 1500,
      "work": "REP"
    }
  ],
  "status": "Approved",
  "approvedBy": "Someone",
  "mayPrint": true
}
```

`status`, `approvedBy`, and `mayPrint` are not stored. The response includes `"ignored": ["status", "approvedBy", "mayPrint"]` and the new `updatedAt` to send on the next edit.

### curl

```bash
curl -sS -X POST 'https://corcondev-motorpool.netlify.app/.netlify/functions/vrf-api' \
  -H 'Authorization: Bearer YOUR_VRF_API_KEY' \
  -H 'Content-Type: application/json' \
  -d '{"action":"update","vrf":"6123","updatedAt":"2026-12-02T08:00:00.000Z","by":"Example Editor","purpose":"replace the fan belt"}'
```

## Get and list

```bash
curl -sS 'https://corcondev-motorpool.netlify.app/.netlify/functions/vrf-api?action=get&vrf=6123' \
  -H 'Authorization: Bearer YOUR_VRF_API_KEY'

curl -sS 'https://corcondev-motorpool.netlify.app/.netlify/functions/vrf-api?action=list&limit=20' \
  -H 'Authorization: Bearer YOUR_VRF_API_KEY'
```

`VRF-6123` and `RSV-109` are accepted. Use the returned `updatedAt` or `rev` on `update`.

## Errors

| Status | `code` | When |
| --- | --- | --- |
| 401 | `unauthorized` | Key missing or wrong |
| 400 | `bad_request` | Not JSON, unknown action, missing unit, job, or lines |
| 400 | `requester_required` | `requestedBy` missing or `MOTORPOOL DEPT.`, or `by` missing on update |
| 400 | `one_requester` | More than one requester |
| 400 | `version_required` | Update without `updatedAt` or `rev` |
| 404 | `not_found` | No reserve for that number |
| 409 | `not_editable` | Approved, Liquidated, Cancelled, Not bought, or any other post-request status |
| 409 | `conflict` | `updatedAt` or `rev` does not match the stored row |
| 409 | `ambiguous` | More than one reserve matches |
| 405 | `method_not_allowed` | Not GET or POST, or GET used for create/update |
| 429 | `rate_limited` | More than 60 calls a minute from one address |
| 502 | `not_confirmed` | The row was not numbered |
| 503 | `not_configured` | `VRF_API_KEY_SHA256` is unset or not 64 hex characters |
| 503 | `numbering_unavailable` | `motorpool_issue_record` is not installed |

A log line is `{ "fn": "vrf-api", "action", "vrf", "code", "status" }`. It does not include the key or the request body.
