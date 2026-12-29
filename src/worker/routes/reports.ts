import { Hono } from "hono";
import type { HonoEnv } from "../env.ts";

export const reportRoutes = new Hono<HonoEnv>();
