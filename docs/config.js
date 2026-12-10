// Address of your Cloudflare Worker. Change the second URL after `npm run deploy`.
window.PILL_CONFIG = {
  apiBase: ["localhost", "127.0.0.1"].includes(location.hostname)
    ? "http://localhost:8787"
    : "https://pill-reminder.YOUR-SUBDOMAIN.workers.dev",
};
