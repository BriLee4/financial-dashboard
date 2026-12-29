import { drizzle } from "drizzle-orm/d1";
// Drizzle takes the whole table map.
// oxlint-disable-next-line import/no-namespace
import * as schema from "./schema.ts";

export function createDb(d1: D1Database) {
	return drizzle(d1, { schema });
}
export type Db = ReturnType<typeof createDb>;
