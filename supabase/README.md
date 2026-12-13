# Accounts

Accounts are optional. The page carries only the project URL and the publishable key; both are public.
What protects data is in `migrations/`: every table has row level security, and `rls_check.sql`
proves one account cannot reach another's cars (it rolls itself back).

- Never commit the service role key, database password or an email API key.
- Running your own copy: create a Supabase project, apply the migrations in order, then set
  `VITE_SUPABASE_URL` and `VITE_SUPABASE_KEY` when building, and your address in
  `packages/site/public/_headers`.
- Set the auth email templates to the files in `templates/` (they need your own SMTP sender).
  The page only understands their link form, `?token_hash=...&type=...`; the default links will
  not complete a sign-up or password reset.
- Set the site URL to your `/coder/` address and the minimum password length to 10.
