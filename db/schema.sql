-- ============================================================================
-- EOGuessr — accounts schema for Supabase (Postgres).
-- Run this once in the Supabase dashboard → SQL Editor → New query → Run.
-- One row per user, mirroring the client's saved progress as a JSON blob, so
-- profile / stats / badges / streak sync across devices. RLS makes each row
-- private to its owner. See SUPABASE_SETUP.md for the full setup.
-- ============================================================================

create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  email        text,
  display_name text,
  best         integer      not null default 0,      -- top daily score (future leaderboard)
  data         jsonb        not null default '{}'::jsonb,  -- the client's progress payload
  updated_at   timestamptz  not null default now()
);

-- Row Level Security: a signed-in user can read & write ONLY their own row.
alter table public.profiles enable row level security;

drop policy if exists "own profile read"   on public.profiles;
drop policy if exists "own profile insert" on public.profiles;
drop policy if exists "own profile update" on public.profiles;

create policy "own profile read"   on public.profiles
  for select using (auth.uid() = id);
create policy "own profile insert" on public.profiles
  for insert with check (auth.uid() = id);
create policy "own profile update" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- Auto-create an empty profile row the moment a new auth user signs up, so the
-- client's first upsert always has a row to merge into.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- Public leaderboard. RLS keeps `profiles` rows private, so we expose ONLY the
-- non-sensitive columns (display name + best score) through a SECURITY DEFINER
-- function — it runs as the owner, reads across all rows, and returns nothing
-- personal. The client calls it via PostgREST RPC: POST /rest/v1/rpc/get_leaderboard.
-- ----------------------------------------------------------------------------
create or replace function public.get_leaderboard(lim integer default 50)
returns table (rank bigint, display_name text, best integer)
language sql
stable
security definer
set search_path = public
as $$
  select row_number() over (order by best desc, updated_at asc) as rank,
         coalesce(nullif(display_name, ''), 'Analyst') as display_name,
         best
  from public.profiles
  where best > 0
  order by best desc, updated_at asc
  limit greatest(1, least(coalesce(lim, 50), 100));
$$;

grant execute on function public.get_leaderboard(integer) to anon, authenticated;
