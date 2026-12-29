import { createMiddleware } from "hono/factory";
import type { HonoEnv } from "../env.ts";
import { ApiError } from "../http.ts";

/** Demo mode is public. Private mode must verify the Cloudflare Access token; fails closed until it does. */
export const requireAccess = createMiddleware<HonoEnv>(async (c, next) => {
	if (c.env.APP_MODE !== "demo") {
		throw new ApiError("unauthorized", "Sign-in is not configured.");
	}
	c.set("userEmail", null);
	await next();
});
