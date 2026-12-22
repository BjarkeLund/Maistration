# Pill Reminder

A small iPhone app (a PWA) that reminds you to take your birth control pill.

- **The app** (`docs/`) is hosted for free on GitHub Pages and added to the iPhone Home Screen.
- **The reminder server** (`worker/`) is a free Cloudflare Worker. Every minute it checks whether
  a reminder is due and sends a push notification to the phone.

## How it works

- You set the **first pill day**, the **last pill day** and the **break** (for example 21 pill days,
  then 7 days off). The cycle repeats from there. A break of 0 means no break.
- On pill days you get a notification at the **daily reminder** time (default 20:30).
- Until you open the app, tap **Pille taget** and confirm with **Ja**, more reminders follow: after
  30 minutes, then 15, then 10, then every 5 minutes, up to 2 hours after the first one
  (20:30 → 22:30, 17 reminders).
- **Udsæt** (snooze) pauses today's reminders for 15 min – 2 hours; after that they start over from
  the first one. Snoozing before the reminder time delays the first reminder instead.
- If a pill day ends without being marked, you get a **"Tog du pillen igår?"** notification the next
  morning (default 09:00). The app then shows an **I did take it** button for yesterday.
- On the first day of each pack, a **"Husk ny pakke i dag"** notification comes an hour after the
  morning check (default 10:00).
- **Grove notifikationer** (on by default, in **Skift skema**) makes the reminder texts more and
  more frantic. Turned off, every reminder just says "Husk din pille;D".
- When marking a pill as taken, the confirm popup asks for the **time** it was taken (default: now).
  **Historik** shows these times as a graph for the last 30 or 90 days, with forgotten days marked.

### Partner mode

On first start the app asks who uses the phone: **Jeg tager p-piller** (the normal app) or
**Jeg er partner**. The partner gets no daily reminders, only:

- **"Pillen er ikke taget"** right after the pill taker's last reminder of the evening, if the pill
  still isn't marked as taken, and
- **"Gårsdagens pille blev ikke taget"** with the next-morning check.

To pair: in the pill taker's app open **Skift skema → Partner → Lav parringskode**. The 6-character
code works once, for 24 hours. Enter it with the access code in the partner's app. The partner can
see the wheel, today's status and the history, but can't change anything.

### Access code

Setting up a new schedule, and pairing a partner, needs the access code. It is stored as the Worker
secret `ACCESS_CODE`, not in the repository. To change it, run this in `worker`:

```powershell
npx wrangler secret put ACCESS_CODE
```

Phones that are already set up keep working; the code is only checked when a phone is set up.

To change the reminder pattern, edit `REMINDER_OFFSETS` / `LAST_REMINDER_OFFSET` in
[worker/src/schedule.js](worker/src/schedule.js). The notification texts (Danish and English, one per
reminder, getting more frantic) are in [worker/src/messages.js](worker/src/messages.js). Deploy again
after changing either (`npm run deploy` in `worker`).

The app is in Danish by default, with an English switch at the top. The language chosen also decides
the language of the notifications. The home screen shows a cycle wheel with pill days, the pill-free
days (**Pillefri**), a **Menstruation** window inside them (by default starting 3 days into the
pill-free days and lasting 3 days, both set in **Skift skema**) and, if turned on there, an
estimated ovulation window 14 days before menstruation.

### Database changes

`worker/migrations/` holds changes for a database created with an older `schema.sql`. Run each new
file once against the live database, before deploying the Worker:

```powershell
npx wrangler d1 execute pill-reminder --remote --file=migrations/0002_lang_ovulation.sql
```
```powershell
npx wrangler d1 execute pill-reminder --remote --file=migrations/0003_spicy_snooze.sql
```
```powershell
npx wrangler d1 execute pill-reminder --remote --file=migrations/0004_partners_history.sql
```
```powershell
npx wrangler d1 execute pill-reminder --remote --file=migrations/0005_period_window.sql
```

## One-time setup

You need [Node.js](https://nodejs.org) (version 20 or newer), a free
[Cloudflare account](https://dash.cloudflare.com/sign-up) and a free GitHub account.

### 1. Set up the Cloudflare Worker

Run these from the `worker` folder:

```powershell
cd worker
```
```powershell
npm install
```
```powershell
npx wrangler login
```

Create the database and copy the `database_id` it prints into
[worker/wrangler.toml](worker/wrangler.toml):

```powershell
npx wrangler d1 create pill-reminder
```

Create the tables:

```powershell
npm run db:init:remote
```

Generate the push keys:

```powershell
npm run vapid
```

- Put the **public key** in `wrangler.toml` as `VAPID_PUBLIC_KEY`.
- Store the **private key** as a secret (paste it when asked):

```powershell
npx wrangler secret put VAPID_PRIVATE_KEY
```

- Store the **access code** people must enter to set up the app:

```powershell
npx wrangler secret put ACCESS_CODE
```

Also edit in `wrangler.toml`:

- `VAPID_SUBJECT` is the contact sent to the push services (Apple, Google, Mozilla). It is set to
  the app's website, so no email address is needed.
- `ALLOWED_ORIGINS` is already set to `https://bjarkelund.github.io` (where the app is hosted).

Deploy:

```powershell
npm run deploy
```

It prints the Worker's address, like `https://pill-reminder.<something>.workers.dev`.

### 2. Point the app at the Worker

In [docs/config.js](docs/config.js), replace `https://pill-reminder.YOUR-SUBDOMAIN.workers.dev` with
the address from the deploy step.

### 3. Publish the app on GitHub Pages

The repository is set to **Settings → Pages → Source: GitHub Actions**. The workflow
[.github/workflows/pages.yml](.github/workflows/pages.yml) publishes the `docs/` folder on every push
to `main` that changes it. The app is live at <https://bjarkelund.github.io/Maistration/>.

After changing `docs/config.js`, commit and push, and the site updates within a minute or two.

### 4. Install on the iPhone

1. Open the GitHub Pages address in **Safari** (it has to be Safari).
2. Tap **Share** → **Add to Home Screen** → **Add**.
3. Open **Pill** from the Home Screen (not from Safari).
4. Fill in your schedule and tap **Save schedule**.
5. Tap **Turn on notifications** and allow them.
6. Tap **Send a test**: a notification should arrive within a few seconds.

Requires iOS 16.4 or newer.

## Good to know

- **Focus / Do Not Disturb** can silence the reminders. Allow the Pill app in your Focus settings if
  you want reminders to come through.
- **If you remove the app from the Home Screen**, the reminders stop. Add it again and save your
  schedule; notifications have to be turned on again too.
- **Changing time zone**: the reminder time follows the time zone the phone had when you last tapped
  **Save schedule**. Save again after travelling.
- **What the server stores**: a random id for the phone, its push address, the schedule, and the days
  marked as taken. No name, email or other personal details.
- **Cost**: well within Cloudflare's free plan (about 1,500 Worker runs a day).

## Running it locally

```powershell
cd worker
```
```powershell
npm run db:init:local
```

Create `worker/.dev.vars` with your keys (this file is not committed):

```
VAPID_PUBLIC_KEY=...
VAPID_PRIVATE_KEY=...
ACCESS_CODE=...
```

Start the Worker (with a URL to trigger the every-minute job by hand):

```powershell
npm run dev
```

Trigger the reminder job once: open `http://localhost:8787/__scheduled?cron=*+*+*+*+*`.

Serve the `docs` folder on port 8080 with any static file server and open `http://localhost:8080`.
Push notifications themselves only work on the real phone with the deployed Worker.

Tests (push encryption and schedule logic):

```powershell
npm test
```

## Files

| Path | What it is |
|---|---|
| `docs/index.html`, `app.js`, `style.css` | The app's screen and logic |
| `docs/wheel.js`, `docs/history.js` | The cycle wheel and the history graph |
| `docs/i18n.js` | Danish and English texts |
| `docs/sw.js` | Service worker: shows notifications, offline support |
| `docs/config.js` | Address of the Worker |
| `docs/manifest.webmanifest`, `icons/` | Home Screen name and icon |
| `worker/src/index.js` | API for the app + the every-minute reminder job |
| `worker/src/schedule.js` | Pill cycle and reminder timing rules |
| `worker/src/push.js` | Sends encrypted Web Push messages (no extra libraries) |
| `worker/schema.sql` | Database tables |
| `worker/wrangler.toml` | Worker settings: schedule, database, public settings |
