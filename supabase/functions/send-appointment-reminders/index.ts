import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const cronSecret = Deno.env.get("CRON_SECRET");
const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
const vapidSubject = Deno.env.get("VAPID_SUBJECT");
const reminderGraceMinutes = 5;

if (!supabaseUrl || !serviceRoleKey || !cronSecret ||
    !vapidPublicKey || !vapidPrivateKey || !vapidSubject) {
  throw new Error("Faltan secretos para enviar recordatorios push.");
}

webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function santiagoDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function nextDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
}

function minuteOfDay(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

function isReminderDue(scheduledTime: string, currentTime: string) {
  const minutesLate = minuteOfDay(currentTime) - minuteOfDay(scheduledTime);
  return minutesLate >= 0 && minutesLate < reminderGraceMinutes;
}

function isPreviousEveningReminderDue(scheduledTime: string, currentTime: string) {
  const minutesLate = minuteOfDay(currentTime) - minuteOfDay(scheduledTime) + 24 * 60;
  return minutesLate >= 0 && minutesLate < reminderGraceMinutes;
}

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return jsonResponse({ error: "Método no permitido." }, 405);
  if (request.headers.get("x-cron-secret") !== cronSecret) {
    return jsonResponse({ error: "No autorizado." }, 401);
  }

  const localNow = santiagoDateParts(new Date());
  const today = `${localNow.year}-${localNow.month}-${localNow.day}`;
  const currentTime = `${localNow.hour}:${localNow.minute}`;
  const { data: preferences, error: preferenceError } = await supabase
    .from("push_reminder_preferences")
    .select("user_id, morning_time, night_time");
  if (preferenceError) {
    console.error("No se pudieron consultar los horarios de recordatorio.");
    return jsonResponse({ error: "No se pudieron consultar los horarios." }, 500);
  }

  const dueReminderGroups = new Map<
    string,
    { type: "morning" | "evening"; appointmentDate: string; scheduledTime: string; userIds: string[] }
  >();
  const addDueReminder = (
    type: "morning" | "evening",
    appointmentDate: string,
    scheduledTime: string,
    userId: string,
  ) => {
    const key = `${type}:${appointmentDate}:${scheduledTime}`;
    const reminder = dueReminderGroups.get(key) ?? {
      type,
      appointmentDate,
      scheduledTime,
      userIds: [],
    };
    reminder.userIds.push(userId);
    dueReminderGroups.set(key, reminder);
  };

  for (const { user_id, morning_time, night_time } of preferences ?? []) {
    const morningTime = morning_time.slice(0, 5);
    const nightTime = night_time.slice(0, 5);
    if (isReminderDue(morningTime, currentTime)) {
      addDueReminder("morning", today, morningTime, user_id);
    }
    if (isReminderDue(nightTime, currentTime)) {
      addDueReminder("evening", nextDate(today), nightTime, user_id);
    }
    if (isPreviousEveningReminderDue(nightTime, currentTime)) {
      addDueReminder("evening", today, nightTime, user_id);
    }
  }

  const dueReminders = [...dueReminderGroups.values()];

  let sent = 0;
  for (const reminder of dueReminders) {
    const { type, appointmentDate, scheduledTime, userIds } = reminder;
    const { data: appointments, error: appointmentError } = await supabase
      .from("appointments")
      .select("user_id, appointment_time")
      .eq("appointment_date", appointmentDate)
      .eq("status", "scheduled")
      .in("user_id", userIds);

    if (appointmentError) {
      console.error("No se pudieron consultar las citas para los recordatorios.");
      return jsonResponse({ error: "No se pudieron consultar las citas." }, 500);
    }

    const appointmentsByUser = new Map<string, string[]>();
    for (const appointment of appointments ?? []) {
      const times = appointmentsByUser.get(appointment.user_id) ?? [];
      times.push(appointment.appointment_time);
      appointmentsByUser.set(appointment.user_id, times);
    }
    if (appointmentsByUser.size === 0) continue;

    const appointmentUserIds = [...appointmentsByUser.keys()];
    const [{ data: subscriptions, error: subscriptionError }, { data: deliveries, error: deliveryError }] =
      await Promise.all([
        supabase.from("push_subscriptions")
          .select("endpoint, user_id, p256dh, auth_key")
          .in("user_id", appointmentUserIds),
        supabase.from("push_reminder_deliveries")
          .select("user_id")
          .eq("appointment_date", appointmentDate)
          .eq("reminder_type", type)
          .eq("scheduled_time", scheduledTime)
          .in("user_id", appointmentUserIds),
      ]);

    if (subscriptionError || deliveryError) {
      console.error("No se pudieron consultar las suscripciones o envíos push.");
      return jsonResponse({ error: "No se pudieron preparar los recordatorios." }, 500);
    }

    const sentUsers = new Set((deliveries ?? []).map(({ user_id }) => user_id));
    const subscriptionsByUser = new Map<string, typeof subscriptions>();
    for (const subscription of subscriptions ?? []) {
      const userSubscriptions = subscriptionsByUser.get(subscription.user_id) ?? [];
      userSubscriptions.push(subscription);
      subscriptionsByUser.set(subscription.user_id, userSubscriptions);
    }

    for (const [userId, times] of appointmentsByUser) {
      if (sentUsers.has(userId)) continue;
      const userSubscriptions = subscriptionsByUser.get(userId) ?? [];
      if (userSubscriptions.length === 0) continue;

      times.sort();
      const schedule = times.map((time) => time.slice(0, 5)).join(", ");
      const isForToday = appointmentDate === today;
      const dayLabel = isForToday ? "Hoy" : "Mañana";
      const body = `${dayLabel} tienes ${times.length} ${
        times.length === 1 ? "hora agendada" : "horas agendadas"
      }: ${schedule}.`;
      let delivered = false;

      for (const subscription of userSubscriptions) {
        try {
          await webpush.sendNotification({
            endpoint: subscription.endpoint,
            keys: { p256dh: subscription.p256dh, auth: subscription.auth_key },
          }, JSON.stringify({
            title: isForToday ? "Tu agenda de hoy" : "Tu agenda de mañana",
            body,
          }), {
            TTL: 86400,
            urgency: "high",
          });
          delivered = true;
        } catch (error) {
          const statusCode = typeof error === "object" && error !== null && "statusCode" in error
            ? error.statusCode
            : undefined;
          if (statusCode === 404 || statusCode === 410) {
            const { error: deleteError } = await supabase
              .from("push_subscriptions")
              .delete()
              .eq("endpoint", subscription.endpoint);
            if (deleteError) console.error("No se pudo eliminar una suscripción push vencida.");
          } else {
            console.error("Falló el envío de una notificación push.");
          }
        }
      }

      if (!delivered) continue;
      const { error: deliveryInsertError } = await supabase
        .from("push_reminder_deliveries")
        .insert({
          user_id: userId,
          appointment_date: appointmentDate,
          reminder_type: type,
          scheduled_time: scheduledTime,
        });
      if (deliveryInsertError) {
        console.error("No se pudo registrar el envío del recordatorio.");
        return jsonResponse({ error: "No se pudo registrar el envío." }, 500);
      }
      sent += 1;
    }
  }

  return jsonResponse({ sent });
});
