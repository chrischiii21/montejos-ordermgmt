-- Lock the database to the server only.
--
-- Run in Supabase → SQL Editor AFTER the app version that reads orders through /api is deployed
-- (the old version reads orders in the browser with the anon key and would stop loading).
--
-- After this, the public anon key can read or change nothing. The app's server routes use the
-- service-role key, which bypasses RLS, so they keep working.
-- Safe to run more than once.

do $$
declare r record;
begin
	-- 1. Row Level Security on every table in the public schema.
	for r in select tablename from pg_tables where schemaname = 'public' loop
		execute format('alter table public.%I enable row level security', r.tablename);
	end loop;

	-- 2. Remove every policy, so anon/authenticated users match none (= no access).
	for r in select policyname, tablename from pg_policies where schemaname = 'public' loop
		execute format('drop policy %I on public.%I', r.policyname, r.tablename);
	end loop;
end $$;

-- 3. Belt and braces: take table, sequence and function rights away from the public roles,
--    including for tables created later.
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables    from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- 4. Check: every row should say rls_enabled = true, and the policy list should be empty.
select tablename, rowsecurity as rls_enabled from pg_tables where schemaname = 'public' order by tablename;
select * from pg_policies where schemaname = 'public';
