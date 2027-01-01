import { sql } from "drizzle-orm";
import {
  bigserial, boolean, doublePrecision, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/**
 * One play of a problem. The city reuses names such as "R-1" (a new Test Runner container, or the
 * Evaluator), so our own uuid is the identity and `cityRunId` is only a label.
 */
export const runs = pgTable("runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  cityUrl: text("city_url").notNull(),
  cityRunId: text("city_run_id").notNull(),
  status: text("status").$type<"JOINING" | "RUNNING" | "ENDED">().notNull().default("JOINING"),
  startsAt: timestamp("starts_at", { withTimezone: true }),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  secondsPerMinute: doublePrecision("seconds_per_minute").notNull().default(9),
  /** Real time at which the city clock showed `startsAt`. */
  realStart: timestamp("real_start", { withTimezone: true }),
  connectedBanks: text("connected_banks").array().notNull().default(sql`'{}'`),
  createdAt: createdAt(),
}, (t) => [index().on(t.cityUrl, t.cityRunId)]);

/** Every event exactly once. The unique key is what makes a repeated delivery harmless. */
export const events = pgTable("events", {
  runId: uuid("run_id").notNull().references(() => runs.id),
  n: integer("n").notNull(),
  kind: text("kind").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  payload: jsonb("payload").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  handledAt: timestamp("handled_at", { withTimezone: true }),
}, (t) => [primaryKey({ columns: [t.runId, t.n] })]);

/** The durable work queue. Two jobs with the same `lane` never run at the same time. */
export const jobs = pgTable("jobs", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  runId: uuid("run_id").references(() => runs.id),
  lane: text("lane").notNull(),
  kind: text("kind").notNull(),
  payload: jsonb("payload").notNull().default({}),
  status: text("status").$type<"PENDING" | "RUNNING" | "DONE" | "FAILED">().notNull().default("PENDING"),
  runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  lastError: text("last_error"),
  createdAt: createdAt(),
}, (t) => [index().on(t.status, t.runAt), index().on(t.lane, t.status)]);

export const messages = pgTable("messages", {
  runId: uuid("run_id").notNull().references(() => runs.id),
  id: text("id").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  bank: text("bank").notNull(),
  customerId: text("customer_id").notNull(),
  customerName: text("customer_name").notNull(),
  customerAccounts: text("customer_accounts").array().notNull(),
  text: text("text").notNull(),
  transferRef: text("transfer_ref"),
  attachments: jsonb("attachments").notNull().default([]),
  /** What the LLM understood. Claims, never facts. */
  reading: jsonb("reading"),
  caseId: uuid("case_id"),
  reply: text("reply"),
  repliedAt: timestamp("replied_at", { withTimezone: true }),
}, (t) => [primaryKey({ columns: [t.runId, t.id] })]);

export const cases = pgTable("cases", {
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => runs.id),
  cityCaseId: text("city_case_id").notNull(),
  kind: text("kind").$type<"THEFT" | "RELEASE" | "QUESTION">().notNull(),
  status: text("status").$type<"OPEN" | "CLOSED">().notNull().default("OPEN"),
  outcome: text("outcome"),
  /** The transfers the caller complains about, once we have found them in the bank's records. */
  transferRefs: text("transfer_refs").array().notNull().default(sql`'{}'`),
  reportedAmount: integer("reported_amount"),
  victimAccount: text("victim_account"),
  /** The investigator's working memory. Small, and rebuilt from records whenever possible. */
  state: jsonb("state").notNull().default({}),
  /** What we were unsure about, shown to officers. */
  doubts: text("doubts").array().notNull().default(sql`'{}'`),
  urgent: boolean("urgent").notNull().default(false),
  messageToCaller: text("message_to_caller"),
  reportToBank: text("report_to_bank"),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
  closedAt: timestamp("closed_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [unique().on(t.runId, t.cityCaseId)]);

/** Which banks a case concerns. This is what the portal uses to decide who may see it. */
export const caseBanks = pgTable("case_banks", {
  caseId: uuid("case_id").notNull().references(() => cases.id),
  bank: text("bank").notNull(),
  role: text("role").$type<"CUSTOMER" | "HOLDER">().notNull(),
}, (t) => [primaryKey({ columns: [t.caseId, t.bank] })]);

/** The trace an officer reads: every step in order, with its reason, documents and evidence. */
export const steps = pgTable("steps", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  runId: uuid("run_id").notNull().references(() => runs.id),
  caseId: uuid("case_id").references(() => cases.id),
  messageId: text("message_id"),
  cityTime: timestamp("city_time", { withTimezone: true }),
  kind: text("kind").$type<"EVENT" | "LOOKUP" | "LLM" | "DECISION" | "ACTION" | "RESULT" | "ERROR">().notNull(),
  title: text("title").notNull(),
  detail: text("detail"),
  /** The bank whose account this step is about. Null means it is about the case as a whole. */
  bank: text("bank"),
  documents: text("documents").array().notNull().default(sql`'{}'`),
  evidence: text("evidence").array().notNull().default(sql`'{}'`),
  data: jsonb("data"),
  createdAt: createdAt(),
}, (t) => [index().on(t.caseId, t.id)]);

/** What callers answered or sent later. Each can be cited as evidence, and is still only a claim. */
export const statements = pgTable("statements", {
  runId: uuid("run_id").notNull().references(() => runs.id),
  /** The city's `ST-` id. */
  id: text("id").notNull(),
  caseId: uuid("case_id").notNull().references(() => cases.id),
  messageId: text("message_id").notNull(),
  info: text("info").notNull(),
  text: text("text").notNull(),
  files: jsonb("files").notNull().default([]),
  at: timestamp("at", { withTimezone: true }).notNull(),
}, (t) => [primaryKey({ columns: [t.runId, t.id] }), index().on(t.caseId)]);

export const actions = pgTable("actions", {
  /** Also sent as the Idempotency-Key, so a retry after a timeout can't act twice. */
  id: uuid("id").primaryKey().defaultRandom(),
  runId: uuid("run_id").notNull().references(() => runs.id),
  caseId: uuid("case_id").notNull().references(() => cases.id),
  cityActionId: text("city_action_id"),
  type: text("type").notNull(),
  request: jsonb("request").$type<Record<string, unknown>>().notNull(),
  status: text("status").$type<"NEW" | "SENT" | "UNKNOWN" | "DONE" | "FAILED">().notNull().default("NEW"),
  result: jsonb("result").$type<Record<string, unknown>>(),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  /** For a freeze request: the temporary freeze it prolongs. Such a request holds no extra money. */
  renews: text("renews"),
  createdAt: createdAt(),
}, (t) => [index().on(t.caseId), index().on(t.runId, t.cityActionId)]);

export const freezes = pgTable("freezes", {
  runId: uuid("run_id").notNull().references(() => runs.id),
  id: text("id").notNull(),
  caseId: uuid("case_id").notNull().references(() => cases.id),
  accountId: text("account_id").notNull(),
  bank: text("bank").notNull(),
  amount: integer("amount").notNull(),
  kind: text("kind").$type<"TEMPORARY" | "PERMANENT">().notNull(),
  status: text("status").$type<"ACTIVE" | "UNDER_REVIEW" | "LAPSED" | "RELEASED">().notNull(),
  basis: text("basis").notNull(),
  evidence: text("evidence").array().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [primaryKey({ columns: [t.runId, t.id] }), index().on(t.caseId)]);

/** Money movements that belong to a case. Feeds the money map and the links between cases. */
export const trail = pgTable("trail", {
  caseId: uuid("case_id").notNull().references(() => cases.id),
  ref: text("ref").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull(),
  amount: integer("amount").notNull(),
  /** How much of `amount` is the stolen money; the rest was there before. */
  stolen: integer("stolen").notNull(),
  fromAccount: text("from_account").notNull(),
  fromBank: text("from_bank").notNull(),
  toAccount: text("to_account").notNull(),
  toBank: text("to_bank").notNull(),
}, (t) => [primaryKey({ columns: [t.caseId, t.ref] }), index().on(t.toAccount)]);

/** Our judgement of each account the money touched. */
export const assessments = pgTable("assessments", {
  caseId: uuid("case_id").notNull().references(() => cases.id),
  accountId: text("account_id").notNull(),
  bank: text("bank").notNull(),
  accountType: text("account_type").notNull(),
  verdict: text("verdict").$type<"INVOLVED" | "UNSURE" | "INNOCENT">().notNull(),
  score: doublePrecision("score").notNull(),
  signals: jsonb("signals").notNull(),
  stolenHere: integer("stolen_here").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.caseId, t.accountId] })]);

export const caseLinks = pgTable("case_links", {
  caseId: uuid("case_id").notNull().references(() => cases.id),
  otherCaseId: uuid("other_case_id").notNull().references(() => cases.id),
  accountId: text("account_id").notNull(),
}, (t) => [primaryKey({ columns: [t.caseId, t.otherCaseId, t.accountId] })]);

export const llmCalls = pgTable("llm_calls", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  runId: uuid("run_id").references(() => runs.id),
  caseId: uuid("case_id").references(() => cases.id),
  messageId: text("message_id"),
  purpose: text("purpose").notNull(),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull(),
  cachedTokens: integer("cached_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull(),
  costUsd: doublePrecision("cost_usd").notNull(),
  ms: integer("ms").notNull(),
  ok: boolean("ok").notNull(),
  createdAt: createdAt(),
}, (t) => [index().on(t.caseId)]);

/** The city's library. `runId` is set only for documents that a RULE_CHANGE brought into one run. */
export const documents = pgTable("documents", {
  id: uuid("id").primaryKey().defaultRandom(),
  docId: text("doc_id").notNull(),
  runId: uuid("run_id").references(() => runs.id),
  issuer: text("issuer").notNull(),
  title: text("title").notNull(),
  issued: text("issued").notNull(),
  effective: text("effective").notNull(),
  replaces: text("replaces"),
  body: text("body").notNull(),
  isPdf: boolean("is_pdf").notNull(),
  withdrawn: boolean("withdrawn").notNull().default(false),
}, (t) => [unique().on(t.docId, t.runId).nullsNotDistinct()]);

/** A bank's freeze rules, compiled from its documents into data our code can follow. */
export const policies = pgTable("policies", {
  bank: text("bank").notNull(),
  runId: uuid("run_id").references(() => runs.id),
  policy: jsonb("policy").notNull(),
  createdAt: createdAt(),
}, (t) => [unique().on(t.bank, t.runId).nullsNotDistinct()]);

export const banks = pgTable("banks", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").$type<"NONE" | "PENDING" | "APPROVED" | "SUSPENDED">().notNull().default("NONE"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const notices = pgTable("notices", {
  id: uuid("id").primaryKey().defaultRandom(),
  bank: text("bank").notNull().references(() => banks.id),
  title: text("title").notNull(),
  body: text("body").notNull(),
  createdBy: text("created_by").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: createdAt(),
});

/** An officer's "this was wrong, because…", matched to later cases by the pattern it was made on. */
export const corrections = pgTable("corrections", {
  id: uuid("id").primaryKey().defaultRandom(),
  caseId: uuid("case_id").notNull().references(() => cases.id),
  bank: text("bank").notNull(),
  accountId: text("account_id"),
  accountType: text("account_type"),
  wrongVerdict: text("wrong_verdict").notNull(),
  rightVerdict: text("right_verdict").$type<"INVOLVED" | "INNOCENT">().notNull(),
  reason: text("reason").notNull(),
  signals: text("signals").array().notNull().default(sql`'{}'`),
  createdBy: text("created_by").notNull(),
  createdAt: createdAt(),
});

// Tables owned by Better Auth. `bankId` and `role` are our additions.
export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  role: text("role").notNull().default("OFFICER"),
  /** One account speaks for a bank. The database enforces it, because two sign-ups can arrive at once. */
  bankId: text("bank_id").unique(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
