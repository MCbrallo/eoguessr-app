-- ============================================================================
-- EOGuessr schema v2 — real leaderboards + ELO duels.
-- Run AFTER schema.sql: Supabase dashboard → SQL Editor → New query → paste → Run.
-- Idempotent: safe to run more than once.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- ELO rating on profiles (duels)
-- ---------------------------------------------------------------------------
alter table public.profiles add column if not exists elo integer not null default 1000;

-- ---------------------------------------------------------------------------
-- Daily scores: one row per user per daily. INSERT-only by design — the first
-- submitted score is final (no update/delete policies), which kills regrinding.
-- ---------------------------------------------------------------------------
create table if not exists public.daily_scores (
  user_id    uuid not null references auth.users(id) on delete cascade,
  day        integer not null,                                   -- daily number (client _dailyMeta().num)
  score      integer not null check (score between 0 and 20000), -- accuracy + efficiency + bet multipliers
  eff        integer not null default 0 check (eff between 0 and 500),
  pure       boolean not null default false,                     -- run without true color
  name       text,                                               -- display name snapshot
  rows       jsonb,                                              -- per-round breakdown
  created_at timestamptz not null default now(),
  primary key (user_id, day)
);
alter table public.daily_scores enable row level security;
drop policy if exists "daily read all" on public.daily_scores;
create policy "daily read all" on public.daily_scores
  for select using (true);
drop policy if exists "daily insert own" on public.daily_scores;
create policy "daily insert own" on public.daily_scores
  for insert with check (auth.uid() = user_id);
-- no UPDATE / DELETE policies on purpose.

create index if not exists daily_scores_day_score on public.daily_scores (day, score desc);

-- v2.1 migration (idempotent): bets can push a daily past the old 6000 cap.
alter table public.daily_scores drop constraint if exists daily_scores_score_check;
alter table public.daily_scores add constraint daily_scores_score_check check (score between 0 and 20000);

-- ---------------------------------------------------------------------------
-- Weekly board: sum of scores over a day range (the client passes the week).
-- ---------------------------------------------------------------------------
create or replace function public.get_weekly(p_from integer, p_to integer)
returns table (user_id uuid, name text, total bigint, played bigint)
language sql stable security definer set search_path = public as $$
  select user_id, max(name), sum(score), count(*)
  from daily_scores
  where day between p_from and p_to
  group by user_id
  order by sum(score) desc
  limit 100;
$$;
grant execute on function public.get_weekly to anon, authenticated;

-- ---------------------------------------------------------------------------
-- ELO reporting: only the WINNER reports, K=24, duplicate-guard 10 minutes.
-- Trust model is client-side for now (documented); the guard caps abuse rate.
-- ---------------------------------------------------------------------------
create table if not exists public.duel_claims (
  winner uuid not null,
  loser  uuid not null,
  at     timestamptz not null default now()
);
alter table public.duel_claims enable row level security;
-- no public policies: only the security-definer function touches it.

create or replace function public.report_duel_win(p_loser uuid)
returns json language plpgsql security definer set search_path = public as $$
declare
  w_elo int; l_elo int; exp numeric; d int;
begin
  if auth.uid() is null then raise exception 'auth required'; end if;
  if p_loser = auth.uid() then raise exception 'self report'; end if;
  if exists (select 1 from duel_claims
             where winner = auth.uid() and loser = p_loser
               and at > now() - interval '10 minutes') then
    return json_build_object('dup', true);
  end if;
  select elo into w_elo from profiles where id = auth.uid();
  select elo into l_elo from profiles where id = p_loser;
  if w_elo is null or l_elo is null then return json_build_object('missing', true); end if;
  exp := 1 / (1 + power(10, (l_elo - w_elo) / 400.0));
  d := greatest(1, round(24 * (1 - exp)));
  update profiles set elo = elo + d, updated_at = now() where id = auth.uid();
  update profiles set elo = greatest(100, elo - d), updated_at = now() where id = p_loser;
  insert into duel_claims (winner, loser) values (auth.uid(), p_loser);
  return json_build_object('delta', d, 'elo', w_elo + d);
end;
$$;
grant execute on function public.report_duel_win to authenticated;

-- ---------------------------------------------------------------------------
-- Public identity WITHOUT exposing email: a view instead of opening profiles.
-- ---------------------------------------------------------------------------
create or replace view public.public_profiles as
  select id, display_name, elo, best from public.profiles;
grant select on public.public_profiles to anon, authenticated;

-- ============================================================================
-- OPTIONAL — test fixtures (run, verify, then delete the rows).
-- Seeds 3 fake daily scores for TODAY so the board can be checked by eye.
-- Replace 552 with the daily number shown in the game's results screen.
-- ============================================================================
-- insert into public.daily_scores (user_id, day, score, eff, pure, name) values
--   (gen_random_uuid(), 552, 4210, 380, false, 'test·orbita'),
--   (gen_random_uuid(), 552, 3140, 220, true,  'test·lynx'),
--   (gen_random_uuid(), 552, 2050, 90,  false, 'test·nadir');
-- NOTE: these violate the FK to auth.users on some projects; if so, create the
-- rows via three throwaway magic-link accounts instead, or temporarily drop the
-- FK. Easiest: just play the daily from two browsers signed into two accounts.
