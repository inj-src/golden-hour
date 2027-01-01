/**
 * Can two people hold one bank's portal, or can a bank lose its portal for good?
 * Stands for: the sign-up hooks (src/web/auth.ts) and the admin's decision (src/web/admin.ts). Requests overlap,
 * so each database call is its own step.
 */
type SignUp = "IDLE" | "CHECKED" | "CREATED" | "FINISHED" | "REFUSED";
type Who = "first" | "second";

let status: "NONE" | "PENDING" | "APPROVED" = "NONE";
let signUp: Record<Who, SignUp> = { first: "IDLE", second: "IDLE" };
let account: Record<Who, boolean> = { first: false, second: false };

const accounts = () => (account.first ? 1 : 0) + (account.second ? 1 : 0);

/** `select count(*) from user where bank_id = ...` */
export const signUpChecksBank = (who: Who) => {
  if (signUp[who] !== "IDLE") return;
  signUp = { ...signUp, [who]: accounts() > 0 ? "REFUSED" : "CHECKED" };
};
/** The database allows one account per bank. */
export const signUpCreatesAccount = (who: Who) => {
  if (signUp[who] !== "CHECKED") return;
  if (accounts() > 0) {
    signUp = { ...signUp, [who]: "REFUSED" };
    return;
  }
  account = { ...account, [who]: true };
  signUp = { ...signUp, [who]: "CREATED" };
};
/** `update banks set status = 'PENDING' where status = 'NONE'` */
export const signUpMarksBankPending = (who: Who) => {
  if (signUp[who] !== "CREATED") return;
  if (status === "NONE") status = "PENDING";
  signUp = { ...signUp, [who]: "FINISHED" };
};
/** We stop after the account was created, before its bank is marked. */
export const serverRestarts = (who: Who) => {
  if (signUp[who] === "CREATED") signUp = { ...signUp, [who]: "FINISHED" };
};
/** What the admin sees and may decide on: whoever has an account has applied. */
const mayDecide = () => accounts() > 0 && status !== "APPROVED";

export const adminApproves = () => {
  if (mayDecide()) status = "APPROVED";
};
/** One transaction. */
export const adminDeclines = () => {
  if (!mayDecide()) return;
  account = { first: false, second: false };
  status = "NONE";
};

const quiet = () => signUp.first !== "CREATED" && signUp.second !== "CREATED";

export const oneAccountPerBank = () => accounts() <= 1;
export const noBankIsLockedOut = () => !(quiet() && accounts() > 0 && status !== "APPROVED" && !mayDecide());
export const nobodyIsApprovedUnseen = () => status !== "APPROVED" || accounts() === 1;
