# Staging runbook (not done yet, needs the owner's approval)

Nothing here has been created. Creating a cloud project, key or DNS name needs the owner's yes first
(see the dev box rules). This is the plan for when that yes comes.

## Why

The simulator ([production-simulation.md](../design/production-simulation.md)) rehearses our rules and our code. It cannot tell us how the
hosted service behaves: real latency, email delivery, rate limits, auth settings, quotas. A second,
throwaway Supabase project can.

## What it would need

1. A second Supabase project named for staging, in its own organisation or at least its own project. Free tier is enough.
   Never reuse the production project (ref `rnrcofhoofhwiiqjqver`) and never copy its data.
2. Apply `supabase/migrations/*` in order, then run `supabase/rls_check.sql`. Expect all seven checks true.
3. Auth settings copied by hand from `supabase/README.md`: site URL, minimum password length 10, the email
   templates in `supabase/templates/`, and an SMTP sender (a test mailbox, not a real one).
4. A staging build of the site: set `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` to the staging project's two public values, deploy to a
   Cloudflare Pages preview on its own subdomain of endyland.com, behind a login (Cloudflare Access) so it is not public.
5. Keys: the publishable key is public. Any service key goes in the macOS Keychain with a row in `~/.claude/CREDENTIALS.md`
   and never in the repo. Seed data comes from the simulator (`@example.invalid` accounts), never from real people.
6. A cap on spend (the free tier has no card) and a log: Supabase's own logs plus the runner output.

## Rehearsals to run there

- Smoke, then standard load, with the real network in the loop (use the same flows as `packages/sim/src/load.ts` but pointed at the staging URL; this needs a real-client driver, not written yet).
- Migration: apply the next migration to a copy filled with a simulated population, time it, check row rules again.
- Rollback: redeploy the previous Pages build, and restore the database from a backup, and write down how long each took.
- Expired and revoked sessions, password reset and email change links with the staging email templates.

## Decisions needed from the owner

- Create the staging Supabase project and a Pages preview? (Cost: free tier. Reversible: yes, delete the project.)
- Which subdomain, and who may open it.
