import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { config } from "../config.ts";
import { log } from "../log.ts";

const run = promisify(execFile);
const MIN_CONFIDENCE = 80;
/** One wrong digit in an amount or an id changes the case. */
const MIN_DIGIT_CONFIDENCE = 60;
const MIN_WORDS = 5;
const MAX_PAGES = 4;

/** Words and the average confidence from tesseract's table, in reading order. */
export function readTable(tsv: string) {
  const rows = tsv.split("\n").slice(1).map((line) => line.split("\t")).filter((c) => c.length === 12 && Number(c[10]) >= 0 && c[11]!.trim());
  const lines = new Map<string, string[]>();
  for (const c of rows) {
    const line = c.slice(1, 5).join(".");
    lines.set(line, [...(lines.get(line) ?? []), c[11]!.trim()]);
  }
  const confidence = rows.length ? rows.reduce((sum, c) => sum + Number(c[10]), 0) / rows.length : 0;
  const worstNumber = Math.min(100, ...rows.filter((c) => /[\d০-৯]/.test(c[11]!)).map((c) => Number(c[10])));
  return { text: [...lines.values()].map((words) => words.join(" ")).join("\n"), words: rows.length, confidence, worstNumber };
}

/** Reads a caller's PDF on this machine, so the picture stays here. Null when we can't read it well enough to rely on. */
export async function readPdfHere(name: string, data: Uint8Array): Promise<string | null> {
  const folder = await mkdtemp(join(tmpdir(), "file-"));
  try {
    const pdf = join(folder, "in.pdf");
    await writeFile(pdf, data);
    await run("pdftoppm", ["-r", "200", "-gray", "-png", "-l", String(MAX_PAGES + 1), pdf, join(folder, "page")], { timeout: 10_000 });
    const pages = (await readdir(folder)).filter((file) => file.endsWith(".png")).sort();
    // Reading only the first pages could miss what the last one says, so a longer file goes to the LLM whole.
    if (pages.length > MAX_PAGES) {
      log.info("a file is too long to read here", { name });
      return null;
    }
    const read = await Promise.all(pages.map(async (page) =>
      readTable((await run("tesseract", [join(folder, page), "-", "-l", config.OCR_LANGUAGES, "--psm", "6", "tsv"], { timeout: 10_000 })).stdout)));
    const sure = read.length > 0 && read.every((page) => page.words >= MIN_WORDS && page.confidence >= MIN_CONFIDENCE && page.worstNumber >= MIN_DIGIT_CONFIDENCE);
    if (!sure) log.info("a file was too unclear to read here", { name, confidence: read.map((page) => Math.round(page.confidence)) });
    return sure ? read.map((page) => page.text).join("\n\n") : null;
  } catch (error) {
    log.error("could not read a file here", error, { name });
    return null;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
