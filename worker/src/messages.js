// Notification texts. With "spicy" on (the default) the reminder bodies get
// more frantic the longer the pill isn't marked as taken: entry i is used for
// REMINDER_OFFSETS[i] in schedule.js (0 = the reminder time, e.g. 20:30).
// If there are more offsets than bodies, the last body is repeated.
// With "spicy" off, every reminder is the plain MILD text.

export const LANGS = ["da", "en"];

const SPICY_TITLE = {
  da: "Pille tid!!!!",
  en: "Pill time!!!!",
};

export const SPICY_BODIES = {
  da: [
    "Tag din pille", // +0    20:30
    "TAG PILLEN!", // +30   21:00
    "Er du ordblind? Tag dig sammen og tag den fucking pille!", // +45   21:15
    "Har jeg lavet den her app til dig uden grund, lock in idiot", // +55   21:25
    "Jaer ok, nu begynder jeg at spamme", // +60   21:30
    "TAG DEN!!!!!!!!!!", // +65   21:35
    "Lorte unge, tag dig SAMMEN!", // +70   21:40
    "En barnevogn koster fuCKING 8000 KR!!!!", // +75   21:45
    "DSB's BARSELSOVERENSKOMST ER FULDSTÆNDIGT PIS!!!!", // +80   21:50
    "Hov, er man en lille fucktard som gerne vil babytrap sin kæreste?", // +85   21:55
    "Du tager sgu selv på abortklinikken du gør", // +90   22:00
    "Skal jeg tage den lille lortepille for dig?", // +95   22:05
    "Så nu har jeg fandme taget en, din tur!", // +100  22:10
    "Jeg løj, kan ikke sluge sådan en *GigA PiLlE*", // +105  22:15
    "Honest, tror bare jeg bliver gay, så er der ingen pregnancy scare", // +110  22:20
    "Sidste change rødhætte, slug eller bliv slugt", // +115  22:25
    "Æd lort, så skriver jeg I morgen tidligt igen hvis du skal være sådan", // +120  22:30
  ],
  en: [
    "Take your pill",
    "TAKE THE PILL!",
    "Can't you read? Get it together and take the fucking pill!",
    "Did I make this app for you for no reason? Lock in, idiot",
    "Yeah ok, now I'm starting to spam",
    "TAKE IT!!!!!!!!!!",
    "You little brat, get it TOGETHER!",
    "A pram costs a fuCKING 8000 KR!!!!",
    "DSB'S PARENTAL LEAVE AGREEMENT IS COMPLETE SHIT!!!!",
    "Oh, are we a little fucktard who wants to baby-trap your partner?",
    "You're going to the abortion clinic on your own, you are",
    "Should I take the stupid little pill for you?",
    "Right, now I've damn well taken one, your turn!",
    "I lied, can't swallow such a *GiGa PiLl*",
    "Honestly, I think I'll just turn gay, then there's no pregnancy scare",
    "Last chance, Little Red Riding Hood, swallow or be swallowed",
    "Eat shit, I'll write again tomorrow morning if you're going to be like that",
  ],
};

const MILD = {
  da: { title: "Husk din pille;D", body: "" },
  en: { title: "Remember your pill;D", body: "" },
};

const MISSED_SPICY = {
  da: {
    title: "🚨🔴❗️🛑 !!!VIGTIG!!!! 🛑❗️🔴🚨 Tog du pillen igår?",
    body: "Banker dig hvis du ikke lige tager dig sammen her, jeg kommer til at være en forfærdelig far, det håber jeg du ved",
  },
  en: {
    title: "🚨🔴❗️🛑 !!!IMPORTANT!!!! 🛑❗️🔴🚨 Did you take the pill yesterday?",
    body: "I'll beat you up if you don't get it together here, I'm going to be a terrible dad, I hope you know that",
  },
};

const MISSED_MILD = {
  da: {
    title: "Tog du pillen i går?",
    body: "Gårsdagens pille blev ikke markeret som taget. Tjek dit pilleark for en sikkerheds skyld.",
  },
  en: {
    title: "Did you take yesterday's pill?",
    body: "Yesterday's pill wasn't marked as taken. Check your pack to be sure.",
  },
};

const NEW_PACK = {
  da: { title: "Husk ny pakke i dag", body: "Du starter ny pakke i dag" },
  en: { title: "New pack today", body: "You start a new pack today" },
};

// Sent to a paired partner's phone.
const PARTNER_LAST = {
  da: {
    title: "😬 Pillen er ikke taget",
    body: "Din kæreste har ikke markeret dagens pille som taget, og den sidste påmindelse er sendt. Måske et lille skub?",
  },
  en: {
    title: "😬 The pill hasn't been taken",
    body: "Your partner hasn't marked today's pill as taken, and the last reminder has been sent. Maybe a little nudge?",
  },
};

const PARTNER_MISSED = {
  da: {
    title: "⚠️ Gårsdagens pille blev ikke taget",
    body: "Din kæreste markerede aldrig gårsdagens pille som taget. Tjek lige op på det.",
  },
  en: {
    title: "⚠️ Yesterday's pill wasn't taken",
    body: "Your partner never marked yesterday's pill as taken. Worth checking in.",
  },
};

export const TEST = {
  da: { title: "Pille tid!!!!", body: "Testbesked: notifikationerne virker 🎉" },
  en: { title: "Pill time!!!!", body: "Test message: notifications are working 🎉" },
};

export const PARTNER_TEST = {
  da: { title: "Partner-test ✅", body: "Du får besked her, hvis en pille bliver glemt." },
  en: { title: "Partner test ✅", body: "You'll be told here if a pill is forgotten." },
};

/**
 * The notification for a due reminder (from dueNotifications).
 * kind: "first" | "repeat" | "missed" | "newpack" | "partnerLast" | "partnerMissed";
 * index: position in REMINDER_OFFSETS.
 */
export function messageFor(lang, kind, index, spicy = true) {
  const l = LANGS.includes(lang) ? lang : "da";
  if (kind === "partnerLast") return PARTNER_LAST[l];
  if (kind === "partnerMissed") return PARTNER_MISSED[l];
  if (kind === "newpack") return NEW_PACK[l];
  if (kind === "missed") return (spicy ? MISSED_SPICY : MISSED_MILD)[l];
  if (!spicy) return MILD[l];
  const bodies = SPICY_BODIES[l];
  return { title: SPICY_TITLE[l], body: bodies[Math.min(index, bodies.length - 1)] };
}
