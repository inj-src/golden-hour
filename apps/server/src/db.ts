import { connect } from "@golden/db";
import { config } from "./config.ts";

export { tables } from "@golden/db";
export const db = connect(config.DATABASE_URL);
