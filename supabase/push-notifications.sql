create table if not exists public.push_subscriptions (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth_key text not null,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push subscriptions own rows" on public.push_subscriptions;
create policy "push subscriptions own rows"
  on public.push_subscriptions for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create index if not exists push_subscriptions_user_id_idx
  on public.push_subscriptions (user_id);

create table if not exists public.push_reminder_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  morning_time time not null,
  night_time time not null,
  constraint push_reminder_preferences_time_order
    check (morning_time < night_time)
);

alter table public.push_reminder_preferences enable row level security;

drop policy if exists "push reminder preferences own rows" on public.push_reminder_preferences;
create policy "push reminder preferences own rows"
  on public.push_reminder_preferences for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create table if not exists public.push_reminder_deliveries (
  user_id uuid not null references auth.users(id) on delete cascade,
  appointment_date date not null,
  reminder_type text not null check (reminder_type in ('morning', 'evening')),
  scheduled_time time not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, appointment_date, reminder_type, scheduled_time)
);

alter table public.push_reminder_deliveries enable row level security;
revoke all on public.push_reminder_deliveries from anon, authenticated;
grant all on public.push_reminder_deliveries to service_role;
