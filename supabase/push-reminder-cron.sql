create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.unschedule(jobid)
from cron.job
where jobname = 'send-push-appointment-reminders';

select cron.schedule(
  'send-push-appointment-reminders',
  '* * * * *',
  $$
    select net.http_post(
      url := 'https://ifelpxlnlvrbshuovohc.supabase.co/functions/v1/send-appointment-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'push-reminder-cron-secret'
        )
      ),
      body := '{}'::jsonb
    );
  $$
);
