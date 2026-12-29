import { app } from "./app.ts";
import type { AppEnv } from "./env.ts";

export default {
	fetch(request, env, ctx) {
		return app.fetch(request, env, ctx);
	},
	async scheduled() {
		// Daily sync is wired up in src/worker/sync.
	},
} satisfies ExportedHandler<AppEnv>;
