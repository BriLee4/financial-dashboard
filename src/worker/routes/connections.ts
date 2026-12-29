import { Hono } from "hono";
import type { HonoEnv } from "../env.ts";

export const connectionRoutes = new Hono<HonoEnv>();
