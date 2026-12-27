// Shows alerts and opens Matchi from them. It answers no requests, so pages load as they would
// without it.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

function read(data) {
  try {
    const { title, body, tag, path } = data.json();
    if (typeof title === "string" && typeof body === "string") return { title, body, tag, path };
  } catch {
    // Browsers take away the right to send if a message shows nothing, so say something true.
  }
  return { title: "A home has come up", body: "Open Matchi to see it.", tag: "matchi" };
}

self.addEventListener("push", (event) => {
  const { title, body, tag, path } = read(event.data);
  event.waitUntil(
    self.registration.showNotification(title, { body, tag, data: path, icon: "/icon-192.png" }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // A page of its own, so a message being written in an open one is not lost.
  const path = event.notification.data;
  if (typeof path === "string" && path.startsWith("/agent?")) {
    event.waitUntil(self.clients.openWindow(path));
    return;
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((page) => new URL(page.url).pathname.startsWith("/agent"));
      return open ? open.focus() : self.clients.openWindow("/agent");
    }),
  );
});
