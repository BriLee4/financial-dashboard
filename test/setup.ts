import { applyD1Migrations } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, inject } from "vite-plus/test";

declare module "vitest" {
	interface ProvidedContext {
		migrations: Array<D1Migration>;
	}
}

// Storage is isolated per test file; migrations are idempotent, so re-applying is cheap.
beforeEach(async () => {
	await applyD1Migrations(env.DB, inject("migrations"));
});
