import { scrub } from "../log.ts";

/** A PIN or one-time code somebody typed out: "my pin is 4821", "OTP: 559210". An amount after the word stays. */
const SECRET = /((?:\bpin|\botp|\bcode|\bpassword|পিন|ওটিপি|কোড)(?:\s*(?:number|no|is|was|ta|holo|chilo|নম্বর|হলো|ছিল|[:=-]))*\s*)[\d০-৯]{4,8}(?![\d০-৯]|,[\d০-৯]|\s*(?:tk|taka|টাকা|hajar|হাজার))/giu;

/** Whose names to hide in one LLM call. */
export type People = { callers: string[]; others?: string[] };

/** Short words in a name ("Md", "Ali") are also ordinary words, so those are hidden only as part of the full name. */
const SHORTEST_PART = 4;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Takes what identifies people out of a text before the LLM sees it. Names come back into its answer.
 * Phone numbers and secret codes don't, because nothing we write may hold them. Account ids stay: the case is about them,
 * and only the banks know whose they are.
 */
export function masker({ callers, others = [] }: People) {
  // An account's owner can be a shop. Hiding "Agent" or "Store" everywhere would change the story, so others go by full name only.
  const parts = [...others.map((name) => name.trim()), ...callers.flatMap((name) => [name.trim(), ...name.split(/\s+/).filter((part) => part.length >= SHORTEST_PART)])];
  const known = [...new Set(parts.filter(Boolean).map((part) => part.toLowerCase()))].sort((a, b) => b.length - a.length);
  const pattern = known.length ? new RegExp(`(?<![\\p{L}\\d])(?:${known.map(escaped).join("|")})(?![\\p{L}\\d])`, "giu") : null;
  const hidden: string[] = [];

  const hide = (text: string) => {
    const safe = scrub(text).replace(SECRET, "$1[code]");
    return pattern ? safe.replace(pattern, (name) => {
      if (!hidden.includes(name)) hidden.push(name);
      return `[NAME_${hidden.indexOf(name) + 1}]`;
    }) : safe;
  };
  const show = <T>(value: T): T => {
    if (typeof value === "string") return value.replace(/\[NAME_(\d+)\]/g, (whole, n) => hidden[Number(n) - 1] ?? whole) as T;
    if (Array.isArray(value)) return value.map(show) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, show(inner)])) as T;
    return value;
  };
  return { hide, show };
}
