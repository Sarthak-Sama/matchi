// Shows alerts and opens Matchi from them. It answers no requests, so pages load as they would
// without it.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function read(data) {
  try {
    const { title, body, tag } = data.json();
    if (typeof title === "string" && typeof body === "string") return { title, body, tag };
  } catch {
    // Browsers take away the right to send if a message shows nothing, so say something true.
  }
  return { title: "A home has come up", body: "Open Matchi to see it.", tag: "matchi" };
}

self.addEventListener("push", (event) => {
  const { title, body, tag } = read(event.data);
  event.waitUntil(self.registration.showNotification(title, { body, tag, icon: "/icon-192.png" }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((page) => new URL(page.url).pathname.startsWith("/agent"));
      // The page remembers its own conversation, so the message never has to carry it.
      return open ? open.focus() : self.clients.openWindow("/agent");
    }),
  );
});
