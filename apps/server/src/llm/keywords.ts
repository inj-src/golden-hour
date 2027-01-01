import type { Reading } from "./understand.ts";

/**
 * Reads a message without the LLM, for when no provider answers. It only sorts the message and picks out what is
 * certain. A message we can't place counts as a theft report, because a missed theft costs more than a needless case.
 */
export function readByKeywords(message: { text: string; attachments: unknown[]; transferRef: string | null }): Reading {
  const text = westernDigits(message.text);
  return {
    intent: intentOf(text, message.attachments.length > 0 || message.transferRef !== null || /TX-\d+/.test(text)),
    aboutOwnAccount: true, otherPerson: null, transferRefs: [...new Set(text.match(/TX-\d+/g) ?? [])],
    accounts: [...new Set(text.match(/\b(?:BC|DW|NB|OH|SK)-\d+/g) ?? [])], amounts: amountsIn(text), numberOfPayments: 1, time: null,
    story: "UNCLEAR", knowsRecipient: "NOT_SAID", recipientName: null, sourceOfMoney: null, givesOrders: false,
    language: languageOf(message.text), summary: "The LLM did not answer, so this message was only sorted by its words.", files: [], byKeywords: true,
  };
}

const THEFT = /\b(stolen|stole|steal|theft|thief|fraud\w*|scam\w*|hack\w*|cheat\w*|unauthori[sz]ed|did ?n[o']t (make|send|do)|churi|chor|protaro\w*|protarona|thok\w*|dhoka|otp|pin)\b|চুরি|চোর|প্রতার|(?<![\u0980-\u09FF])ঠক|ধোঁকা|হ্যাক|ওটিপি|পিন/i;
/** A sum in such a message may be the one that was promised, not the one that was paid. */
const PROMISED = /\b(promised?|loans?|lottery|lotari|prizes?|reward|jackpot)\b|লোন|ঋণ|লটারি|পুরস্কার/i;
const PAID = /\b(paid|gave|sent|diyech\w*|disi|dilam)\b|দিয়েছ|দিলাম/i;
const MONEY = /\b(money|taka|tk|bdt|salary|beton|funds?|payment|balance|account|accounts|acc|card|wallet)\b|টাকা|৳|বেতন|অ্যাকাউন্ট|একাউন্ট|কার্ড|ওয়ালেট/i;
/** Paying to get a loan or a prize out is a common fraud, not a request about frozen money. */
const PAID_TO_RELEASE = /\b(paid|pay|sent|send)\b.{0,60}\bto (release|unfreeze|unblock)\b/i;
const MONEY_LEFT = /\b(gese|geche|gechhe|gelo|gone|missing|lost|kete|nai|pathai\w*|pathiye\w*|sent|lottery)\b|গেছে|গেল|কেটে|নাই|নেই|পাঠ|উধাও/i;
/** Money that is held now. "Freeze it" and "atke din" are what a victim asks for, so they don't count. */
const STUCK = /\b(atke(?! (din|den|dao|diben|felun|felen|rakhun|rakhen))|atka|frozen|unfreeze|blocked|stuck)\b|\brelease\b.{0,40}\b(money|taka|tk|salary|funds?|amount|payment|account|it)\b|\b(money|taka|tk|salary|funds?|amount|payment|account)\b.{0,40}\brelease\b|আটকে (আছে|গেছে|র\S*েছে)|আটকা পড়|আনফ্রিজ|ফ্রিজ (হ\S*েছে|হ\S*ে|করা (আছে|হ\S*েছে))/i;
const BALANCE = /\b(balance|koto (taka|tk) (ache|achhe|ase))\b|ব্যালেন্স|কত টাকা আছে/i;
const SERVICE = /\b(open|opens|hours?|khola|bondho|close[sd]?|branch|fees?|charges?|limit|koytay?|kokhon|when)\b|খোলা|বন্ধ(?!ু)|শাখা|(?<![\u0980-\u09FF])ফি(?![\u0980-\u09FF])|চার্জ|লিমিট|কখন|কয়টা/i;
const THANKS = /\b(thanks?|thank you|dhonn?obad|salam)\b|ধন্যবাদ/i;

function intentOf(text: string, hasProof: boolean): Reading["intent"] {
  if (THEFT.test(text) || PAID_TO_RELEASE.test(text)) return "THEFT_REPORT";
  if (STUCK.test(text) && MONEY.test(text) && !PROMISED.test(text)) return "RELEASE_REQUEST";
  // Whoever sends a file or names a payment or a sum wants it looked at.
  if (hasProof || (PROMISED.test(text) && PAID.test(text)) || MONEY_LEFT.test(text) || amountsIn(text).length > 0) return "THEFT_REPORT";
  if (BALANCE.test(text)) return "ACCOUNT_QUESTION";
  if (SERVICE.test(text)) return "GENERAL_QUESTION";
  if (THANKS.test(text)) return "NOT_A_REQUEST";
  return "THEFT_REPORT";
}

const BANGLA_ZERO = "০".charCodeAt(0);
const westernDigits = (text: string) => text.replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - BANGLA_ZERO));

/** People write the currency on either side. Between two numbers it belongs to the first. A number after "pin" or "code" is no sum. */
const SUM = /(?<![\w:/-])(?:(?<!\d[ \t]*)(taka|tk|bdt|৳|টাকা)\.?[ \t]*)?(?<![\w:/-])(?<!(?:\b(?:pin|otp|code)|পিন|ওটিপি|কোড)[ \t:]*)(?!0\d)(\d[\d,]*(?:\.\d+)?)[ \t]*((?:hajar|hazar|thousand|lakh|lac)(?![a-z])|হাজার|লাখ|লক্ষ)?[ \t]*(taka|tk|bdt|৳|টাকা)?/gi;

/** The one sum a message names. Of several we can't say which is the lost one, so then we name none. */
function amountsIn(text: string): number[] {
  if (PROMISED.test(text)) return [];
  const sums = new Set<number>();
  for (const [, before, digits, unit, after] of text.matchAll(SUM)) {
    if (!unit && !before && !after) continue;
    const times = !unit ? 1 : /lakh|lac|লাখ|লক্ষ/i.test(unit) ? 100_000 : 1000;
    const sum = Math.round(Number(digits!.replaceAll(",", "")) * times);
    if (sum > 0) sums.add(sum);
  }
  return sums.size === 1 ? [...sums] : [];
}

const BANGLISH = /\b(ami|amar|amake|apni|apnar|apnara|ache|achhe|hoise|hoyeche|korte|korben|bolben|theke|kintu|ekhon|dhonn?obad|khola|koy\w*|kobe|vai|bhai)\b/i;
const languageOf = (text: string): Reading["language"] => (/[\u0980-\u09FF]/.test(text) ? "BANGLA" : BANGLISH.test(text) ? "BANGLISH" : "ENGLISH");
