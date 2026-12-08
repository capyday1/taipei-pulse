-- =====================================================================
-- 雙北市實體活動搜尋器 (TAIPEI-PULSE) — Supabase 雲端資料庫完整建置 SQL
-- 請在 Supabase Dashboard -> SQL Editor 貼上執行（一次性執行即可）
-- =====================================================================

-- 1. 管理員名單表（不公開於前端程式碼，由資料庫 RLS 驗證權限）
create table if not exists public.admin_emails (
  email text primary key,
  created_at timestamptz default now()
);
alter table public.admin_emails enable row level security;

-- 判斷目前登入者是否為 Admin 的安全函式
create or replace function public.is_admin()
returns boolean
language sql
security definer
stable
as $$
  select exists (
    select 1 from public.admin_emails
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

-- 讓前端可安全查詢「我自己是否為 Admin」（不洩漏管理員名單）
create or replace function public.am_i_admin()
returns boolean
language sql
security definer
stable
as $$
  select public.is_admin();
$$;

-- 2. 全站活動互動統計（觀看數、喜歡數、收藏數 → 驅動熱門 TOP 30）
create table if not exists public.event_stats (
  event_id text primary key,
  views integer not null default 0,
  likes integer not null default 0,
  saves integer not null default 0,
  updated_at timestamptz default now()
);
alter table public.event_stats enable row level security;
drop policy if exists "public read event_stats" on public.event_stats;
create policy "public read event_stats" on public.event_stats for select using (true);

-- 原子性累加／調整活動統計（防併發覆寫）
create or replace function public.bump_event_stat(p_event_id text, p_field text, p_delta integer default 1)
returns integer
language plpgsql
security definer
as $$
declare
  v_new integer;
begin
  if p_field not in ('views', 'likes', 'saves') then
    raise exception 'invalid field';
  end if;
  if p_delta < -1 or p_delta > 1 then
    raise exception 'invalid delta';
  end if;

  insert into public.event_stats (event_id, views, likes, saves)
  values (p_event_id, 0, 0, 0)
  on conflict (event_id) do nothing;

  if p_field = 'views' then
    update public.event_stats set views = greatest(0, views + p_delta), updated_at = now()
    where event_id = p_event_id returning views into v_new;
  elsif p_field = 'likes' then
    update public.event_stats set likes = greatest(0, likes + p_delta), updated_at = now()
    where event_id = p_event_id returning likes into v_new;
  else
    update public.event_stats set saves = greatest(0, saves + p_delta), updated_at = now()
    where event_id = p_event_id returning saves into v_new;
  end if;

  return coalesce(v_new, 0);
end;
$$;

-- 3. 會員雲端收藏＆按讚（跨手機與電腦同步）
create table if not exists public.user_favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id text not null,
  created_at timestamptz default now(),
  primary key (user_id, event_id)
);
alter table public.user_favorites enable row level security;
drop policy if exists "own favorites" on public.user_favorites;
create policy "own favorites" on public.user_favorites
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create table if not exists public.user_event_likes (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id text not null,
  created_at timestamptz default now(),
  primary key (user_id, event_id)
);
alter table public.user_event_likes enable row level security;
drop policy if exists "own likes" on public.user_event_likes;
create policy "own likes" on public.user_event_likes
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

-- 4. 匿名與會員討論區（支援按讚、檢舉滿 3 次自動隱藏、Admin 刪除／復原）
create table if not exists public.comments (
  id text primary key,
  event_id text not null,
  author text not null,
  user_id uuid references auth.users(id) on delete set null,
  text text not null check (char_length(text) between 1 and 400),
  likes integer not null default 0,
  report_count integer not null default 0,
  hidden_by_reports boolean not null default false,
  created_at timestamptz default now()
);
create index if not exists idx_comments_event on public.comments (event_id, created_at desc);
alter table public.comments enable row level security;

drop policy if exists "read visible comments or admin" on public.comments;
create policy "read visible comments or admin" on public.comments
  for select using (not hidden_by_reports or public.is_admin());

drop policy if exists "anyone can post comment" on public.comments;
create policy "anyone can post comment" on public.comments
  for insert with check (true);

drop policy if exists "admin manage comments" on public.comments;
create policy "admin manage comments" on public.comments
  for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.bump_comment_like(p_comment_id text, p_delta integer default 1)
returns integer
language plpgsql
security definer
as $$
declare v_new integer;
begin
  if p_delta not in (-1, 1) then raise exception 'invalid delta'; end if;
  update public.comments set likes = greatest(0, likes + p_delta)
  where id = p_comment_id returning likes into v_new;
  return coalesce(v_new, 0);
end;
$$;

-- 5. 貼文檢舉佇列（匿名可檢舉，達 3 次自動隱藏；僅 Admin 可看與處理）
create table if not exists public.post_reports (
  id text primary key,
  event_id text not null,
  event_title text,
  post_id text not null,
  post_author text,
  post_text text,
  reason text not null,
  status text not null default 'pending',
  created_at timestamptz default now()
);
alter table public.post_reports enable row level security;
drop policy if exists "anyone can submit report" on public.post_reports;
create policy "anyone can submit report" on public.post_reports for insert with check (true);
drop policy if exists "admin manage reports" on public.post_reports;
create policy "admin manage reports" on public.post_reports
  for all using (public.is_admin()) with check (public.is_admin());

create or replace function public.submit_post_report(
  p_id text, p_event_id text, p_event_title text,
  p_post_id text, p_post_author text, p_post_text text, p_reason text
)
returns void
language plpgsql
security definer
as $$
begin
  insert into public.post_reports (id, event_id, event_title, post_id, post_author, post_text, reason)
  values (p_id, p_event_id, p_event_title, p_post_id, p_post_author, p_post_text, p_reason);

  update public.comments
  set report_count = report_count + 1,
      hidden_by_reports = (report_count + 1 >= 3)
  where id = p_post_id;
end;
$$;

-- 6. 提報正確資訊／下架建議
create table if not exists public.corrections (
  id text primary key,
  event_id text,
  event_title text,
  type text not null,
  message text not null,
  contact text,
  status text not null default 'pending',
  created_at timestamptz default now()
);
alter table public.corrections enable row level security;
drop policy if exists "anyone can submit correction" on public.corrections;
create policy "anyone can submit correction" on public.corrections for insert with check (true);
drop policy if exists "admin manage corrections" on public.corrections;
create policy "admin manage corrections" on public.corrections
  for all using (public.is_admin()) with check (public.is_admin());

-- 7. 站長信箱（建議改進／談合作／上架活動）
create table if not exists public.inbox_messages (
  id text primary key,
  category text not null,
  subject text not null,
  message text not null,
  contact text,
  status text not null default 'unread',
  created_at timestamptz default now()
);
alter table public.inbox_messages enable row level security;
drop policy if exists "anyone can send inbox" on public.inbox_messages;
create policy "anyone can send inbox" on public.inbox_messages for insert with check (true);
drop policy if exists "admin manage inbox" on public.inbox_messages;
create policy "admin manage inbox" on public.inbox_messages
  for all using (public.is_admin()) with check (public.is_admin());

-- 8. Admin 手動覆寫活動＆手動新增活動（全站訪客即時看到修改）
create table if not exists public.event_overrides (
  event_id text primary key,
  data jsonb not null default '{}'::jsonb,
  hidden boolean not null default false,
  updated_at timestamptz default now()
);
alter table public.event_overrides enable row level security;
drop policy if exists "public read overrides" on public.event_overrides;
create policy "public read overrides" on public.event_overrides for select using (true);
drop policy if exists "admin manage overrides" on public.event_overrides;
create policy "admin manage overrides" on public.event_overrides
  for all using (public.is_admin()) with check (public.is_admin());

create table if not exists public.custom_events (
  id text primary key,
  data jsonb not null,
  created_at timestamptz default now()
);
alter table public.custom_events enable row level security;
drop policy if exists "public read custom_events" on public.custom_events;
create policy "public read custom_events" on public.custom_events for select using (true);
drop policy if exists "admin manage custom_events" on public.custom_events;
create policy "admin manage custom_events" on public.custom_events
  for all using (public.is_admin()) with check (public.is_admin());

-- =====================================================================
-- 最後一步（請把下面這行改成你的 Admin Google 信箱後取消註解執行一次）：
-- insert into public.admin_emails (email) values ('你的Google信箱@gmail.com') on conflict do nothing;
-- =====================================================================
