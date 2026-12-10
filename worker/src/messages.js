// Notification texts. Reminder bodies get more frantic the longer the pill
// isn't marked as taken: entry i is used for REMINDER_OFFSETS[i] in
// schedule.js (0 = the reminder time, e.g. 20:30). If there are more offsets
// than bodies, the last body is repeated.

export const REMINDER_TITLE = {
  da: "Pille tid!!!!",
  en: "Pill time!!!!",
};

export const REMINDER_BODIES = {
  da: [
    "Tag din pille 💊", // +0    20:30
    "Hallo? Pillen venter stadig på dig.", // +30   21:00
    "Tag den nu!", // +45   21:15
    "Seriøst, tag den nu! 😤", // +55   21:25
    "Pillen er ikke til pynt. TAG DEN.", // +60   21:30
    "Jeg giver ikke op. Det burde du heller ikke.", // +65   21:35
    "HVAD LAVER DU, VIL DU BLIVE GRAVID?!?!", // +70   21:40
    "Tænk på bleskiftene. TAG PILLEN.", // +75   21:45
    "Det tager 3 sekunder. TRE. SEKUNDER.", // +80   21:50
    "Pillen føler sig glemt og ensom 😢", // +85   21:55
    "Klokken er 22. Ved du, hvor din pille er?", // +90   22:00
    "Jeg er begyndt at øve vuggeviser… 🎶", // +95   22:05
    "TAG. DEN. PILLE.", // +100  22:10
    "Skal jeg ringe til din mor?", // +105  22:15
    "Navneforslag til babyen: Pille-Peter? 👶", // +110  22:20
    "Det her er IKKE en øvelse! 🚨", // +115  22:25
    "To timer?! Pillen ligger der STADIG.", // +120  22:30
    "Mens du læste det her, kunne du have taget den.", // +125  22:35
    "EN BARNEVOGN KOSTER 8.000 KR. TAG PILLEN.", // +130  22:40
    "Jeg er bare en notifikation, men jeg er bekymret.", // +135  22:45
    "PILLE. NU. INGEN UNDSKYLDNINGER.", // +140  22:50
    "Har du overvejet at tage din pille? Bare en idé. 🙂", // +145  22:55
    "Snart sengetid. Pillen FØRST!!!", // +150  23:00
    "AAAAAAAAAH! 😱💊", // +155  23:05
    "Jeg stopper ikke, før du trykker “Pille taget”.", // +160  23:10
    "Sidste chance for en rolig nat… TAG DEN!", // +165  23:15
    "Okay, nu tigger jeg. Vær nu sød. 🙏", // +170  23:20
    "Næstsidste advarsel. Næsten sidste. TAG DEN!!!", // +175  23:25
    "Jeg giver op for i aften. Tag den alligevel, og tryk “Pille taget”! 💊", // +180  23:30
  ],
  en: [
    "Take your pill 💊",
    "Hello? Your pill is still waiting for you.",
    "Take it now!",
    "Seriously, take it now! 😤",
    "The pill is not a decoration. TAKE IT.",
    "I'm not giving up. Neither should you.",
    "WHAT ARE YOU DOING, DO YOU WANT TO GET PREGNANT?!?!",
    "Think of the nappy changes. TAKE THE PILL.",
    "It takes 3 seconds. THREE. SECONDS.",
    "Your pill feels forgotten and lonely 😢",
    "It's 10 pm. Do you know where your pill is?",
    "I've started practising lullabies… 🎶",
    "TAKE. THE. PILL.",
    "Should I call your mum?",
    "Baby name idea: Pill-ip? 👶",
    "This is NOT a drill! 🚨",
    "Two hours?! The pill is STILL there.",
    "In the time it took to read this, you could have taken it.",
    "A PRAM COSTS A FORTUNE. TAKE THE PILL.",
    "I'm just a notification, but I'm worried.",
    "PILL. NOW. NO EXCUSES.",
    "Have you considered taking your pill? Just an idea. 🙂",
    "Bedtime soon. Pill FIRST!!!",
    "AAAAAAAAAH! 😱💊",
    "I won't stop until you tap “Pill taken”.",
    "Last chance for a quiet night… TAKE IT!",
    "Okay, now I'm begging. Please. 🙏",
    "Second-to-last warning. Almost last. TAKE IT!!!",
    "I give up for tonight. Take it anyway, and tap “Pill taken”! 💊",
  ],
};

export const MISSED = {
  da: {
    title: "Tog du pillen i går? 🤔",
    body: "Gårsdagens pille blev aldrig markeret som taget. Tjek dit pilleark for en sikkerheds skyld.",
  },
  en: {
    title: "Did you take yesterday's pill? 🤔",
    body: "Yesterday's pill was never marked as taken. Check your pack to be sure.",
  },
};

export const TEST = {
  da: { title: "Pille tid!!!!", body: "Testbesked: notifikationerne virker 🎉" },
  en: { title: "Pill time!!!!", body: "Test message: notifications are working 🎉" },
};

export const LANGS = ["da", "en"];

/** The notification for a due reminder (from dueNotifications). */
export function messageFor(lang, kind, reminderIndex) {
  const l = LANGS.includes(lang) ? lang : "da";
  if (kind === "missed") return MISSED[l];
  const bodies = REMINDER_BODIES[l];
  return { title: REMINDER_TITLE[l], body: bodies[Math.min(reminderIndex, bodies.length - 1)] };
}
