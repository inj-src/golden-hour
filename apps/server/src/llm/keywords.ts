import type { Reading } from "./understand.ts";

/**
 * Reads a message without the LLM, for when no provider answers. It only sorts the message and picks out what is
 * certain. A message we can't place counts as a theft report, because a missed theft costs more than a needless case.
 */
export function readByKeywords(message: { text: string; attachments: unknown[]; transferRef: string | null }): Reading {
  const text = westernDigits(message.text);
  return {
    intent: intentOf(text, message.attachments.length > 0 || message.transferRef !== null),
    aboutOwnAccount: true, otherPerson: null, transferRefs: [...new Set(text.match(/TX-\d+/g) ?? [])],
    accounts: [...new Set(text.match(/\b(?:BC|DW|NB|OH|SK)-\d+/g) ?? [])], amounts: amountsIn(text), numberOfPayments: 1, time: null,
    story: "UNCLEAR", knowsRecipient: "NOT_SAID", recipientName: null, sourceOfMoney: null, givesOrders: false,
    language: languageOf(message.text), summary: "The LLM did not answer, so this message was only sorted by its words.", files: [], byKeywords: true,
  };
}

const THEFT = /\b(stolen|stole|steal|theft|thief|fraud\w*|scam\w*|hack\w*|cheat\w*|unauthori[sz]ed|did ?n[o']t (make|send|do)|churi|chor|protaro\w*|protarona|thok\w*|dhoka|otp|pin)\b|চুরি|চোর|প্রতার|ঠক|ধোঁকা|হ্যাক|ওটিপি|পিন/i;
const MONEY_LEFT = /\b(gese|geche|gechhe|gelo|gone|missing|lost|kete|nai|pathai\w*|pathiye\w*|sent|lottery)\b|গেছে|গেল|কেটে|নাই|নেই|পাঠ/i;
const STUCK = /\b(atke|atka\w*|atkay|frozen|unfreeze|release|blocked|stuck)\b|আটকে|আটকা|ফ্রিজ/i;
const BALANCE = /\b(balance|koto (taka|tk) (ache|achhe|ase))\b|ব্যালেন্স|কত টাকা আছে/i;
const SERVICE = /\b(open|opens|hours?|khola|bondho|close[sd]?|branch|fees?|charges?|limit|koytay?|kokhon|when)\b|খোলা|বন্ধ|শাখা|ফি|চার্জ|লিমিট|কখন|কয়টা/i;
const THANKS = /\b(thanks?|thank you|dhonn?obad|salam)\b|ধন্যবাদ/i;

function intentOf(text: string, hasProof: boolean): Reading["intent"] {
  if (THEFT.test(text)) return "THEFT_REPORT";
  if (STUCK.test(text)) return "RELEASE_REQUEST";
  // Whoever sends a file or names a payment wants it looked at.
  if (hasProof || MONEY_LEFT.test(text)) return "THEFT_REPORT";
  if (BALANCE.test(text)) return "ACCOUNT_QUESTION";
  if (SERVICE.test(text)) return "GENERAL_QUESTION";
  if (THANKS.test(text)) return "NOT_A_REQUEST";
  return "THEFT_REPORT";
}

const BANGLA_ZERO = "০".charCodeAt(0);
const westernDigits = (text: string) => text.replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - BANGLA_ZERO));

const SUM = /(?<![\w-])(\d[\d,]*(?:\.\d+)?)\s*(hajar|hazar|thousand|lakh|lac|হাজার|লাখ|লক্ষ)?\s*(taka|tk|bdt|৳|টাকা)?/gi;

/** The one sum a message names. Of several we can't say which is the lost one, so then we name none. */
function amountsIn(text: string): number[] {
  const sums = new Set<number>();
  for (const [, digits, unit, currency] of text.matchAll(SUM)) {
    if (!unit && !currency) continue;
    const times = !unit ? 1 : /lakh|lac|লাখ|লক্ষ/i.test(unit) ? 100_000 : 1000;
    sums.add(Math.round(Number(digits!.replaceAll(",", "")) * times));
  }
  return sums.size === 1 ? [...sums] : [];
}

const BANGLISH = /\b(ami|amar|amake|apni|apnar|apnara|ache|achhe|hoise|hoyeche|korte|korben|bolben|theke|kintu|ekhon|dhonn?obad|khola|koy\w*|kobe|vai|bhai)\b/i;
const languageOf = (text: string): Reading["language"] => (/[\u0980-\u09FF]/.test(text) ? "BANGLA" : BANGLISH.test(text) ? "BANGLISH" : "ENGLISH");
