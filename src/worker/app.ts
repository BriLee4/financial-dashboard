import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import type { HonoEnv } from "./env.ts";
import type { ErrorDto } from "../shared/contract.ts";
import { ApiError } from "./http.ts";
import { ProviderError } from "./providers/types.ts";
import { connectionRoutes } from "./routes/connections.ts";
import { ledgerRoutes } from "./routes/ledger.ts";
import { reportRoutes } from "./routes/reports.ts";
import { requireAccess, requireSameOrigin } from "./security/access.ts";
import { securityHeaders } from "./security/headers.ts";
import { ensureDemoData } from "./sync/demo.ts";

export const app = new Hono<HonoEnv>();

app.use(securityHeaders({ dev: import.meta.env.DEV }));
app.use(requireAccess);

app.use("/api/*", async (c, next) => {
	if (c.env.APP_MODE === "demo") {
		if (c.req.method !== "GET" && c.req.method !== "HEAD") {
			throw new ApiError("demo_read_only", "The demo is read-only, so changes aren't saved.");
		}
		await ensureDemoData(c.env);
	}
	await next();
	c.header("Cache-Control", "no-store");
});
app.use(requireSameOrigin);

app.route("/api", reportRoutes);
app.route("/api", ledgerRoutes);
app.route("/api", connectionRoutes);

app.all("/api/*", () => {
	throw new ApiError("not_found", "No such endpoint.");
});
app.all("*", async (c) => {
	const asset = await c.env.ASSETS.fetch(c.req.raw);
	// A copy, because the original's headers are read-only and we add security headers.
	return new Response(asset.body, asset);
});

/** The error to show, or null for one that nobody expected. */
function toApiError(err: Error): ApiError | null {
	if (err instanceof ApiError) {
		return err;
	}
	if (err instanceof ProviderError) {
		return new ApiError("provider_error", err.message);
	}
	// Hono throws these itself, for example when a body isn't valid JSON.
	if (err instanceof HTTPException && err.status === 403) {
		return new ApiError("forbidden", "That isn't allowed.");
	}
	if (err instanceof HTTPException && err.status < 500) {
		return new ApiError("bad_request", "The request isn't valid.");
	}
	return null;
}

app.onError((err, c) => {
	const known = toApiError(err);
	if (!known) {
		// Log the name only: messages from providers or D1 can contain financial data.
		console.error("unhandled error", { name: err.name, path: c.req.path });
	}
	const { code, message, status } = known ?? new ApiError("internal", "Something went wrong.");
	return c.json<ErrorDto>({ error: { code, message } }, status);
});
