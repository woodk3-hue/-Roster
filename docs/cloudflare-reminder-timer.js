// Shift Roster: reminder timer (a separate, free Cloudflare Worker named "shiftroster-reminder-timer").
// Every 5 minutes it asks the app's notification sender to send any reminders that are due, so swap
// email, claim and event reminders arrive on time. It sends no data and holds no secrets; the sender
// only sends what is due, so an extra run does no harm.
// Set up in Cloudflare: Workers & Pages → Create → Worker → paste this → Deploy, then
// Settings → Trigger events → Add → Cron trigger → */5 * * * *
export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(fetch('https://myshiftroster.app/api/notify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"kind":"due"}'
    }));
  },
  async fetch() {
    return new Response('Shift Roster reminder timer: sends due reminders every 5 minutes.');
  }
};
