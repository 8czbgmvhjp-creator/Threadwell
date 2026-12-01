# Backend copies

`functions/` holds reference copies of the Supabase edge functions (deployed with verify_jwt: connect true, callback false).
They live outside `supabase/` on purpose, so the Supabase GitHub integration never auto-deploys them.

Tests (need `npm i esbuild`): `node backend/tests/registry.test.mjs` and `node backend/tests/clinical.test.mjs`,
run from a folder that contains `shared.ts` and `connect_main.ts` (the source the functions are built from).
