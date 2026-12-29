import { app } from "./app.ts";
import type { AppEnv } from "./env.ts";
import { ensureDemoData } from "./sync/demo.ts";
import { createSyncContext, syncAll } from "./sync/sync.ts";

export default {
	fetch(request, env, ctx) {
		return app.fetch(request, env, ctx);
	},
	/** Daily. */
	async scheduled(_controller, env) {
		if (env.APP_MODE === "private") {
			await syncAll(createSyncContext(env));
		}
		if (env.APP_MODE === "demo") {
			await ensureDemoData(env);
		}
	},
} satisfies ExportedHandler<AppEnv>;
