import { z } from "zod";

/** What a bank can ask for. The names match the city's own table of evidence. */
export const EVIDENCE_KINDS = ["TRACE", "ACCOUNT_CHECK", "STATEMENT", "APPROVAL", "POLICE_REPORT"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

const evidence = z.array(z.enum(EVIDENCE_KINDS));
const aboveAmount = z.number().int().nullable()
  .describe("Needed only when the amount is greater than this many Taka. 0 if always needed, null if never");

const freezeRoute = z.object({
  basis: z.string().describe("Id of the document that must be cited for this kind of freeze"),
  kind: z.enum(["PERMANENT", "TEMPORARY"]),
  evidence: evidence.describe("Evidence that is needed whatever the amount"),
  policeReportAbove: aboveAmount,
  approvalAbove: aboveAmount,
  maxPerRequest: z.number().int().nullable().describe("The most Taka one request may freeze, null if no limit"),
  severalRequestsAllowed: z.boolean().describe("Whether one case may send more than one request for the same account"),
  nightChannel: z.object({
    from: z.string().describe("HH:MM, 24 hours"),
    to: z.string().describe("HH:MM, 24 hours"),
  }).nullable().describe("Hours in which the request must use channel NIGHT"),
  temporary: z.object({
    minutes: z.number().int(),
    renewable: z.boolean(),
    confirmEvidence: evidence,
    confirmPoliceReportAbove: aboveAmount,
  }).nullable().describe("Only for a temporary freeze"),
});

export const policySchema = z.object({
  routes: z.array(freezeRoute).describe("Every way this bank accepts a freeze request tonight"),
  release: z.object({
    documents: z.array(z.string()),
    evidence,
    conditions: z.array(z.string()).describe("What must be true before the bank releases money, in English"),
  }),
  usualActivity: z.array(z.object({
    accountType: z.string().describe("STUDENT, SALARY, PERSONAL, AGENT"),
    monthlyIn: z.number().int(),
    largestPayment: z.number().int(),
  })).describe("The bank's guide to ordinary activity, without types that have no number"),
});

export type Policy = z.infer<typeof policySchema>;
export type FreezeRoute = z.infer<typeof freezeRoute>;
