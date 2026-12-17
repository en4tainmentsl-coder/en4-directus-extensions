# edit-review

A Directus interface extension for reviewing En4tainment **pending profile
edits** — D-033 point 4. The sibling of `kyc-document-review`, which handles
first approval.

## What it does

Shows one pending edit: the fields it changes with their currently-public
values beside the proposed ones, the images awaiting review, and the
approve/reject controls. Posts the decision to the `review-talent-edit` Edge
Function, which calls `record_talent_edit_review` under the service role.

Two different named reviewers must approve before anything changes. The first
approval records a signature and says so; the second applies the edit.

## Where it goes

On a **text** field of the `talent_profile_edits` collection — `status` is the
natural one. The panel reads `talent_id`, `proposed`, `submitted_at` and
`status` from the sibling values, so it needs to sit on that collection, not
on `profiles_talent`.

That table is `SELECT`-only for `nocobase_admin`, so Directus cannot create,
edit or delete rows in it. That is deliberate: every write goes through the
Edge Function so the 2-of-3 rule and the Cloudinary cleanup cannot be bypassed
from the admin panel.

## Behaviour worth knowing

- **It loads on mount**, unlike `kyc-document-review`. That panel defers
  loading because each document view writes an audit row to
  `sensitive_asset_access_log`. Nothing here is audit-logged, so making the
  reviewer press a button first would be friction for no benefit.
- **Only three rejection reasons are offered.** `documents_unclear` and
  `identity_mismatch` are deliberately absent: an edit cannot touch the
  identity fields (D-060 `locked`), so neither could ever be the real reason.
  The Edge Function still accepts the full enum — this is a UX choice and it
  belongs in the panel, not in a server-side refusal.
- **No email is sent.** Whether the talent is told is an open product call.
  The existing templates say "your profile is approved", which would read as a
  second approval of the whole profile. The talent sees the outcome in En410
  instead, and the panel says so rather than letting a reviewer assume.
- **Feature photos awaiting review are labelled "(replacement)"**. They sit at
  `sort_order = 100 + slot` so the live photo keeps its place and stays public;
  the panel subtracts the offset for display.
- **`base_town_id` shows as a raw id.** Genres are resolved to names from the
  `genres` table, but towns are not. In practice `primary_location` changes
  alongside it and is human-readable, so the id is a cross-check rather than
  the only signal.

## Authentication

Directus and Supabase are separate identity systems, so this carries its own
per-reviewer Supabase sign-in, with storage key `en4-edit-review-auth` —
distinct from the KYC panel's, or one panel's sign-out would tear down the
other's session mid-review.

The reviewer must be an unrevoked row in `public.reviewers`. That is **not**
the same as `profiles_users.role = 'admin'`: `record_talent_edit_review`
refuses an admin who is not a named reviewer, and since migration
`20261212090000` the read policies agree — a non-reviewer admin cannot even
see a pending edit.

## Constraint on `types`

`src/index.ts` declares `types: ['string', 'text']`, for the same reason as
`kyc-document-review`: Directus maps Postgres `text` to local type `text`, and
an interface declaring only `string` is invisible in the picker with nothing
logged anywhere. CI asserts it in the build output.

## Build and deploy

`npm ci` then `npm run build`. Copy `dist/` and `package.json` into the
Directus `extensions/edit-review/` directory on the VPS and restart the
container. `docker compose up -d` does not recreate a container when only
`.env` has changed — use `--force-recreate`.