import { Hono } from "hono";
import type { HonoEnv } from "./env.ts";
import type { ErrorDto } from "../shared/contract.ts";
import { ApiError } from "./http.ts";
import { connectionRoutes } from "./routes/connections.ts";
import { ledgerRoutes } from "./routes/ledger.ts";
import { reportRoutes } from "./routes/reports.ts";
import { requireAccess } from "./security/access.ts";

export const app = new Hono<HonoEnv>();

app.use(requireAccess);

app.use("/api/*", async (c, next) => {
	if (c.env.APP_MODE === "demo" && c.req.method !== "GET" && c.req.method !== "HEAD") {
		throw new ApiError("demo_read_only", "The demo is read-only, so changes aren't saved.");
	}
	await next();
	c.header("Cache-Control", "no-store");
});

app.route("/api", reportRoutes);
app.route("/api", ledgerRoutes);
app.route("/api", connectionRoutes);

app.all("/api/*", () => {
	throw new ApiError("not_found", "No such endpoint.");
});
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

app.onError((err, c) => {
	if (err instanceof ApiError) {
		return c.json<ErrorDto>({ error: { code: err.code, message: err.message } }, err.status);
	}
	// Log the name only: messages from providers or D1 can contain financial data.
	console.error("unhandled error", { name: err.name, path: c.req.path });
	return c.json<ErrorDto>({ error: { code: "internal", message: "Something went wrong." } }, 500);
});
