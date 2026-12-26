self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data?.json() || {};
  } catch (error) {
    console.error("No se pudo leer el contenido del push.", error);
  }

  event.waitUntil(self.registration.showNotification(payload.title || "Huellas de Vida", {
    body: payload.body || "Tienes una cita agendada para mañana.",
    icon: new URL("./public/favicon.svg", self.registration.scope).href,
    badge: new URL("./public/favicon.svg", self.registration.scope).href,
    data: { url: self.registration.scope },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if (new URL(client.url).origin === self.location.origin) {
        await client.navigate(self.registration.scope);
        return client.focus();
      }
    }
    return self.clients.openWindow(self.registration.scope);
  })());
});
