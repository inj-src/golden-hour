import { and, count, eq, tables as schema } from "@golden/db";
import { BANK_IDS, type BankId } from "@golden/shared";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import type { Context, MiddlewareHandler } from "hono";
import { config } from "../config.ts";
import { db, tables } from "../db.ts";

const isBank = (id: unknown): id is BankId => BANK_IDS.includes(id as BankId);

export const auth = betterAuth({
  baseURL: config.PUBLIC_URL,
  secret: config.AUTH_SECRET,
  trustedOrigins: [config.PUBLIC_URL, ...(process.env.NODE_ENV === "production" ? [] : ["http://localhost:5173"])],
  database: drizzleAdapter(db, { provider: "pg", schema }),
  // An account belongs to the bank it applied for. This endpoint would let an officer move to another bank.
  disabledPaths: ["/update-user"],
  emailAndPassword: { enabled: true, minPasswordLength: 10 },
  // Set by the proxy in front of us. Without it, one person's failed sign-ins would block everyone's.
  advanced: { ipAddress: { ipAddressHeaders: ["x-real-ip"] } },
  rateLimit: { enabled: true, customRules: { "/sign-in/email": { window: 60, max: 20 }, "/sign-up/email": { window: 60, max: 5 } } },
  user: {
    additionalFields: {
      // Nobody can choose a role while signing up. `bankId` is only an application until an admin approves it.
      role: { type: "string", input: false, defaultValue: "OFFICER" },
      bankId: { type: "string", required: false, input: true },
    },
  },
  databaseHooks: {
    user: {
      create: {
        // One account speaks for a bank. Otherwise a stranger could join a bank that is already approved.
        before: async (user) => {
          if (user.email === config.ADMIN_EMAIL) return { data: { ...user, role: "ADMIN", bankId: null } };
          if (!isBank(user.bankId)) throw new APIError("BAD_REQUEST", { message: "Choose your bank." });
          const [held] = await db.select({ n: count() }).from(tables.user).where(eq(tables.user.bankId, user.bankId));
          if (held!.n > 0) throw new APIError("CONFLICT", { message: "This bank already has a portal account." });
          return { data: { ...user, role: "OFFICER" } };
        },
        after: async (user) => {
          const { bankId } = user as { bankId?: string | null };
          if (bankId) {
            await db.update(tables.banks).set({ status: "PENDING", updatedAt: new Date() })
              .where(and(eq(tables.banks.id, bankId), eq(tables.banks.status, "NONE")));
          }
        },
      },
      update: {
        before: async ({ role: _role, bankId: _bankId, ...allowed }: Record<string, unknown>) => ({ data: allowed }),
      },
    },
  },
});

/** Creates our own admin on the first start. */
export async function ensureAdmin() {
  const [admin] = await db.select().from(tables.user).where(eq(tables.user.email, config.ADMIN_EMAIL));
  if (!admin) {
    await auth.api.signUpEmail({ body: { name: "Golden Hour admin", email: config.ADMIN_EMAIL, password: config.ADMIN_PASSWORD } });
  }
}

export type Visitor = { id: string; name: string; email: string; role: string; bankId: BankId | null; bankStatus: string | null };
export type Env = { Variables: { visitor: Visitor; bank: BankId } };

export async function visitorOf(c: Context): Promise<Visitor | null> {
  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!session) return null;
  const { id, name, email } = session.user;
  const { role, bankId } = session.user as unknown as { role: string; bankId: BankId | null };
  const [bank] = bankId ? await db.select().from(tables.banks).where(eq(tables.banks.id, bankId)) : [];
  return { id, name, email, role, bankId, bankStatus: bank?.status === "NONE" ? "PENDING" : bank?.status ?? null };
}

export const adminOnly: MiddlewareHandler<Env> = async (c, next) => {
  const visitor = await visitorOf(c);
  if (!visitor) return c.json({ error: "SIGN_IN" }, 401);
  if (visitor.role !== "ADMIN") return c.json({ error: "NOT_ALLOWED" }, 403);
  c.set("visitor", visitor);
  return next();
};

/** Checked on every request, so a suspension works at once, even in a page that is already open. */
export const approvedBankOnly: MiddlewareHandler<Env> = async (c, next) => {
  const visitor = await visitorOf(c);
  if (!visitor) return c.json({ error: "SIGN_IN" }, 401);
  if (!visitor.bankId || visitor.bankStatus !== "APPROVED") return c.json({ error: "NOT_APPROVED" }, 403);
  c.set("visitor", visitor);
  c.set("bank", visitor.bankId);
  return next();
};
