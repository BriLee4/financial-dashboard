import { Hono } from "hono";
import type { HonoEnv } from "../env.ts";

export const ledgerRoutes = new Hono<HonoEnv>();
