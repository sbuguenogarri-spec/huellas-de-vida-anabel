import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const cronSecret = Deno.env.get("CRON_SECRET");
const vapidPublicKey = Deno.env.get("VAPID_PUBLIC_KEY");
const vapidPrivateKey = Deno.env.get("VAPID_PRIVATE_KEY");
const vapidSubject = Deno.env.get("VAPID_SUBJECT");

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
    hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(({ type, value }) => [type, value]));
}

function nextDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + 1)).toISOString().slice(0, 10);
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
  if (Number(localNow.hour) < 20) return jsonResponse({ sent: 0, reason: "outside-reminder-hour" });

  const appointmentDate = nextDate(`${localNow.year}-${localNow.month}-${localNow.day}`);
  const { data: appointments, error: appointmentError } = await supabase
    .from("appointments")
    .select("user_id, appointment_time")
    .eq("appointment_date", appointmentDate)
    .eq("status", "scheduled");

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
  if (appointmentsByUser.size === 0) return jsonResponse({ sent: 0, reason: "no-appointments" });

  const userIds = [...appointmentsByUser.keys()];
  const [{ data: subscriptions, error: subscriptionError }, { data: deliveries, error: deliveryError }] =
    await Promise.all([
      supabase.from("push_subscriptions")
        .select("endpoint, user_id, p256dh, auth_key")
        .in("user_id", userIds),
      supabase.from("push_reminder_deliveries")
        .select("user_id")
        .eq("appointment_date", appointmentDate)
        .in("user_id", userIds),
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

  let sent = 0;
  for (const [userId, times] of appointmentsByUser) {
    if (sentUsers.has(userId)) continue;
    const userSubscriptions = subscriptionsByUser.get(userId) ?? [];
    if (userSubscriptions.length === 0) continue;

    times.sort();
    const firstTime = times[0].slice(0, 5);
    const body = `Mañana tienes ${times.length} ${
      times.length === 1 ? "hora agendada" : "horas agendadas"
    }, desde las ${firstTime}.`;
    let delivered = false;

    for (const subscription of userSubscriptions) {
      try {
        await webpush.sendNotification({
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth_key },
        }, JSON.stringify({ title: "Recordatorio de tu agenda", body }), {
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
      .insert({ user_id: userId, appointment_date: appointmentDate });
    if (deliveryInsertError) {
      console.error("No se pudo registrar el envío del recordatorio.");
      return jsonResponse({ error: "No se pudo registrar el envío." }, 500);
    }
    sent += 1;
  }

  return jsonResponse({ sent, appointmentDate });
});
