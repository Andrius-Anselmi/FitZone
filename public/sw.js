// Service worker do app: só recebe o lembrete por push e mostra a
// notificação. Não guarda nada em cache, para o app nunca ficar preso numa
// versão velha.

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data?.text() };
  }

  // No iPhone, um push que não mostra notificação faz o sistema cancelar a
  // inscrição; por isso sempre há uma, mesmo sem texto.
  event.waitUntil(
    self.registration.showNotification(data.title || "FitZone", {
      body: data.body || "Você tem uma reserva na academia.",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: data.tag,
      data: { url: data.url || "/" },
    }),
  );
});

// Tocar na notificação abre o app (ou traz para a frente, se já aberto)
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((janelas) => {
        const aberta = janelas.find((j) => "focus" in j);
        return aberta ? aberta.focus() : self.clients.openWindow(url);
      }),
  );
});
