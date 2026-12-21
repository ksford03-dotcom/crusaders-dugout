-- Crusaders Dugout Manager: one-time database setup.
-- Paste this whole file into Supabase > SQL Editor > New query, put your two
-- emails in the last line, and press Run. Safe to run again.

-- 1. Where the lineup lives: one row per document
--    ("meta/team" for the roster and depth chart, "games/<id>" for each game).
create table if not exists public.docs (
  path        text primary key,
  data        jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  text
);

-- 2. Who may edit. Everyone else can only view.
create table if not exists public.editors (
  email text primary key
);

alter table public.docs    enable row level security;
alter table public.editors enable row level security;

-- 3. "Is the person asking signed in with an editor email?"
create or replace function public.is_editor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.editors
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_editor() from public;
grant execute on function public.is_editor() to anon, authenticated;

-- 4. The lock: anyone with the link reads; only editors write.
drop policy if exists "anyone can read the lineup" on public.docs;
drop policy if exists "editors can add"            on public.docs;
drop policy if exists "editors can change"         on public.docs;
drop policy if exists "editors can remove"         on public.docs;

create policy "anyone can read the lineup" on public.docs
  for select to anon, authenticated using (true);
create policy "editors can add" on public.docs
  for insert to authenticated with check (public.is_editor());
create policy "editors can change" on public.docs
  for update to authenticated using (public.is_editor()) with check (public.is_editor());
create policy "editors can remove" on public.docs
  for delete to authenticated using (public.is_editor());

grant select on public.docs to anon, authenticated;
grant insert, update, delete on public.docs to authenticated;
revoke all on public.editors from anon, authenticated;

-- 5. Live updates between phones.
alter table public.docs replica identity full;
do $$
begin
  alter publication supabase_realtime add table public.docs;
exception when duplicate_object then null;
end $$;

-- 6. YOUR TWO EMAILS GO HERE (keep the quotes). Add more the same way later.
insert into public.editors (email) values
  ('you@example.com'),
  ('headcoach@example.com')
on conflict do nothing;

-- Private notes: one row per signed-in coach; only that coach can read or write it.
create table if not exists public.private_notes (
  owner text primary key default (auth.jwt() ->> 'email'),
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
alter table public.private_notes enable row level security;
revoke all on public.private_notes from anon;
grant select, insert, update, delete on public.private_notes to authenticated;
create policy "owner reads own notes" on public.private_notes for select to authenticated using (owner = (auth.jwt() ->> 'email'));
create policy "owner adds own notes" on public.private_notes for insert to authenticated with check (owner = (auth.jwt() ->> 'email'));
create policy "owner changes own notes" on public.private_notes for update to authenticated using (owner = (auth.jwt() ->> 'email')) with check (owner = (auth.jwt() ->> 'email'));
create policy "owner removes own notes" on public.private_notes for delete to authenticated using (owner = (auth.jwt() ->> 'email'));
