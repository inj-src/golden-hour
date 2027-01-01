/** Phone numbers in the city ("01XXX-220871") and real Bangladeshi ones, with or without +88. */
// Written with or without gaps, in Latin or Bangla digits. Never inside a longer number, an id or a decimal.
const PHONE = /(?<![\p{L}\d.])(?:\+?(?:88|৮৮)[\s-]?)?[0০][\s-]?[1১](?:[\s-]?[\dX০-৯]){9}(?![\p{L}\d০-৯])/giu;

/** Removes phone numbers from anything that is about to be logged or stored as a trace. */
export const scrub = (text: string) => text.replace(PHONE, "[phone]");

export function scrubData<T>(value: T): T {
  return value === undefined ? value : JSON.parse(scrub(JSON.stringify(value)));
}

const write = (level: string, message: string, data?: unknown) =>
  console.log(scrub(JSON.stringify({ time: new Date().toISOString(), level, message, data })));

export const log = {
  info: (message: string, data?: unknown) => write("info", message, data),
  error: (message: string, error: unknown, data?: object) =>
    write("error", message, { ...data, error: error instanceof Error ? error.message : String(error) }),
};
