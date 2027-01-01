import { z } from "zod";

const env = z.object({
  DATABASE_URL: z.string(),
  CITY_URL: z.string().url().transform((url) => url.replace(/\/$/, "")),
  CITY_KEY: z.string().min(1),
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_API_KEY_FALLBACK: z.string().optional(),
  OPENAI_BASE_URL: z.string().url().optional(),
  LLM_MODEL: z.string().default("gpt-6-luna"),
  /** Tesseract's names for the languages in callers' files. */
  OCR_LANGUAGES: z.string().default("eng+ben"),
  /** "off" sends callers' words and files to the LLM as they are, to compare the two. */
  MASKING: z.enum(["on", "off"]).default("on"),
  AUTH_SECRET: z.string().min(32),
  PUBLIC_URL: z.string().url().default("http://localhost:4000"),
  PORT: z.coerce.number().default(4000),
  ADMIN_EMAIL: z.string().email(),
  ADMIN_PASSWORD: z.string().min(10),
}).safeParse(process.env);

if (!env.success) {
  console.error("Missing or wrong settings:", env.error.issues.map((i) => i.path.join(".")).join(", "));
  process.exit(1);
}

export const config = env.data;
