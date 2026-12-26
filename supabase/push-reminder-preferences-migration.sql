begin;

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

alter table public.push_reminder_deliveries
  add column if not exists reminder_type text not null default 'evening';

alter table public.push_reminder_deliveries
  drop constraint if exists push_reminder_deliveries_pkey;

alter table public.push_reminder_deliveries
  add constraint push_reminder_deliveries_pkey
  primary key (user_id, appointment_date, reminder_type);

alter table public.push_reminder_deliveries
  alter column reminder_type drop default;

commit;
