# Multi-company database

For a **new, empty** Supabase project only.

**Apply, in this order:** `migrations/0001` … `0007` as the `postgres` role, then `seed.sql`. `seed.sql` can be run again; the migrations can't, so a later change is a new numbered file. Before selling anything the owner must set the plan prices, which are 0.

**Who sees what** is one list at the top of `0005_access.sql`. The company always comes from the login (`my_company()`); a write needs `my_open_company()`, which is empty while a company is suspended or cancelled. Servers use the service key, which skips all of this: they must send `company_id` themselves (a missing one is an error, never a guess).

**Adding a table safely**
1. In a new migration: `company_id uuid not null default public.my_company() references public.companies on delete cascade`, unique keys, indexes and links that start with `company_id`, and `alter table … enable row level security`.
2. It is now closed to the app; servers can use it. To open it, add a policy `for select to authenticated using (company_id = (select public.my_company()) and (…))` plus a grant for exactly the columns the app may write, never `company_id`.
3. Add a row for it to `fixture()` in the test. The test finds the table by itself and fails until you do.

A new function is closed too. If the app may run it, grant it to `authenticated`, use `security definer set search_path = ''`, and take the company and role from `my_open_company()` / `my_role()`. An id in the arguments is only a question, never proof.

**Test** (in memory, touches nothing else)
```
node supabase/saas/tests/companies.mjs            # about 10 s
node supabase/saas/tests/companies.mjs --faults   # breaks the rules on purpose; each must be caught; --part 1/4 … 4/4 side by side takes under a minute
node supabase/saas/tests/companies.mjs --speed    # main queries with 20,000 calls; fails over 500 ms
```
