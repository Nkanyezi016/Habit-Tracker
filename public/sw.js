// Service worker: shows the 2-hourly reminder and opens the app when it is tapped.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (error) {
    data = { body: event.data ? event.data.text() : '' };
  }

  event.waitUntil(
    self.registration.showNotification(data.title || 'Flourish', {
      body: data.body || 'Time to log what you did today.',
      tag: data.tag || 'log-reminder',
      icon: '/assets/icons/icon-192.png',
      badge: '/assets/icons/icon-192.png',
      // A habit reminder can be snoozed from the notification itself.
      actions: data.habitId ? [{ action: 'snooze-hour', title: 'Snooze 1 hour' }] : [],
      data: { url: data.url || '/', habitId: data.habitId || null }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  const habitId = event.notification.data && event.notification.data.habitId;

  if (event.action === 'snooze-hour' && habitId) {
    // Puts this habit's reminder off for an hour. Uses the same sign-in as the app; nothing else is sent.
    event.waitUntil(
      fetch('/api/reminders/snooze', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ habitId, minutes: 60 })
      }).catch(() => {})
    );
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      for (const client of windows) {
        if ('focus' in client) {
          client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    })
  );
});
