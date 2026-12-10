// Address of the Cloudflare Worker (the local one when testing on this computer).
window.PILL_CONFIG = {
  apiBase: ["localhost", "127.0.0.1"].includes(location.hostname)
    ? "http://localhost:8787"
    : "https://pill-reminder.bjarkehlund.workers.dev",
};
