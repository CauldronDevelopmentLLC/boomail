# notify

The notify layer owns new-mail updates: IMAP IDLE on the server, the /api/events Server-Sent Events stream, live unseen counts, the unseen count in the page title and browser notifications. It owns the notify prefs section. There is no sound.

## Files

- `server/api/events.get.js`: `GET /api/events`. Sends the INBOX counts at once, then `folder`, `new` and `expunged` events, and a `: ping` every 25 s. Each ping checks the session; when it has expired the stream sends `session {"state":"expired"}` and ends.
- `server/utils/notify-hub.js`: one INBOX watcher (`MailStore.watch`, IDLE in the real adapter) per session, shared by all its tabs. It stops when the last tab leaves.
- `stores/notify.js`: live folder counts (`notifyStore.folders`), the INBOX unseen count in the tab title, and browser notifications. Notifications show only while the tab is in the background, and never play a sound.
- `components/NotifyOptions.vue`: the Notifications options panel (`/options/notifications`). It turns notifications on or off (on by default) and asks the browser for permission.
- `plugins/notify.js`: adds the messages, registers the panel and starts the store.

Other layers that need live counts listen to `this.$events.on('folder', ...)` themselves.
