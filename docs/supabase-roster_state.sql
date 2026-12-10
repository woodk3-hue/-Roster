-- Shift Roster: "☁ My Account" (admin only) saves the whole app to the owner's fridge (Supabase)
-- account, so the owner's phone and computer stay in sync. Run once in Supabase → SQL Editor.
-- One row per account and copy (slot 'main' for the real app, 'test' for the test copy).

create table if not exists public.roster_state (
  user_id    uuid   not null default auth.uid() references auth.users(id) on delete cascade,
  slot       text   not null default 'main',
  state      jsonb,
  roster     jsonb,
  job_cards  jsonb,
  roster_sig text,
  jc_sig     text,
  saved_at   bigint,
  device     text,
  primary key (user_id, slot)
);

-- Only the signed-in owner of a row can see or change it
alter table public.roster_state enable row level security;

drop policy if exists "roster_state: own rows" on public.roster_state;
create policy "roster_state: own rows" on public.roster_state
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Let signed-in accounts use the table (their rows only, because of the policy above),
-- and make Supabase's web service notice the new table straight away
grant select, insert, update, delete on public.roster_state to authenticated;
notify pgrst, 'reload schema';
