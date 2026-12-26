begin;

alter table public.push_reminder_deliveries
  add column if not exists scheduled_time time;

update public.push_reminder_deliveries as deliveries
set scheduled_time = case deliveries.reminder_type
  when 'morning' then preferences.morning_time
  else preferences.night_time
end
from public.push_reminder_preferences as preferences
where preferences.user_id = deliveries.user_id
  and deliveries.scheduled_time is null;

update public.push_reminder_deliveries
set scheduled_time = time '00:00'
where scheduled_time is null;

alter table public.push_reminder_deliveries
  alter column scheduled_time set not null;

alter table public.push_reminder_deliveries
  drop constraint if exists push_reminder_deliveries_pkey;

alter table public.push_reminder_deliveries
  add constraint push_reminder_deliveries_pkey
  primary key (user_id, appointment_date, reminder_type, scheduled_time);

commit;
