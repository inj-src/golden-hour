import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { askLlm } from "../llm/gateway.ts";

const run = promisify(execFile);
const SCAN_HAS_LESS_TEXT_THAN = 50;

/** The words of a PDF. Only scans, which hold no text of their own, go to the LLM. */
export async function textOfPdf(name: string, data: Uint8Array): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "library-"));
  try {
    await writeFile(join(folder, "in.pdf"), data);
    await run("pdftotext", ["-layout", join(folder, "in.pdf"), join(folder, "out.txt")], { timeout: 15_000 });
    const text = (await readFile(join(folder, "out.txt"), "utf8")).trim();
    if (text.length >= SCAN_HAS_LESS_TEXT_THAN) return text;
  } finally {
    await rm(folder, { recursive: true });
  }
  const { text } = await askLlm({
    purpose: "read scanned document", instructions: "Copy out all the text of this document, word for word.",
    input: name, files: [{ name, data }], schema: z.object({ text: z.string() }),
  });
  return text;
}
