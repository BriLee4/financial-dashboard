import { asc, count, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { z } from "zod";
import { exchangeInput, linkTokenInput } from "../../shared/contract.ts";
import type { ConnectionDto, SyncResultDto } from "../../shared/contract.ts";
import { createDb } from "../db/client.ts";
import { accounts, connections } from "../db/schema.ts";
import type { AppEnv, HonoEnv } from "../env.ts";
import { ApiError } from "../http.ts";
import { getProvider } from "../providers/index.ts";
import { encryptToken } from "../security/crypto.ts";
import { createSyncContext, readAccessToken, syncConnection } from "../sync/sync.ts";
import { validate } from "./validate.ts";

/** Columns are listed so that the token ciphertext can't slip into a response. */
function selectConnections(env: AppEnv) {
	return createDb(env.DB)
		.select({
			id: connections.id,
			provider: connections.provider,
			institutionName: connections.institutionName,
			status: connections.status,
			lastSyncedAt: connections.lastSyncedAt,
			lastError: connections.lastError,
			// Partway through an update, the cursor is JSON.
			importing: sql`coalesce(${connections.cursor} LIKE '{%', false)`.mapWith(Boolean),
			accountCount: count(accounts.id),
		})
		.from(connections)
		.leftJoin(accounts, eq(accounts.connectionId, connections.id))
		.groupBy(connections.id)
		.orderBy(asc(connections.createdAt), asc(connections.id))
		.$dynamic();
}

/** The full row, for server-side use only. */
async function findConnection(env: AppEnv, id: string) {
	const [connection] = await createDb(env.DB)
		.select()
		.from(connections)
		.where(eq(connections.id, id));
	if (!connection) {
		throw new ApiError("not_found", "No such connection.");
	}
	return connection;
}

/**
 * The demo fills any empty database it is given. A bank added to that same database would be public
 * until the demo next checks it.
 */
async function refuseDemoDatabase(env: AppEnv) {
	const [demo] = await createDb(env.DB)
		.select({ id: connections.id })
		.from(connections)
		.where(eq(connections.provider, "fake"))
		.limit(1);
	if (demo) {
		throw new ApiError(
			"forbidden",
			"This database holds the demo's data. Give the private app its own before connecting a bank.",
		);
	}
}

async function createLinkToken(env: AppEnv, input: z.output<typeof linkTokenInput>) {
	const provider = getProvider(env, "plaid");
	if (!input.connectionId) {
		await refuseDemoDatabase(env);
		return provider.createLinkToken({ kind: input.kind });
	}
	const connection = await findConnection(env, input.connectionId);
	return provider.createLinkToken({
		kind: input.kind,
		accessToken: await readAccessToken(env, connection),
	});
}

/** Stores a new connection's token, encrypted, and returns the connection's ID. */
async function saveConnection(env: AppEnv, input: z.output<typeof exchangeInput>): Promise<string> {
	const db = createDb(env.DB);
	await refuseDemoDatabase(env);
	if (input.institutionId && !input.allowDuplicate) {
		const [duplicate] = await db
			.select({ id: connections.id })
			.from(connections)
			.where(eq(connections.institutionId, input.institutionId));
		if (duplicate) {
			throw new ApiError("already_connected", `${input.institutionName} is already connected.`);
		}
	}
	const provider = getProvider(env, "plaid");
	const { accessToken, externalId } = await provider.exchangePublicToken(input.publicToken);

	const [existing] = await db
		.select({ id: connections.id })
		.from(connections)
		.where(eq(connections.externalId, externalId));
	const id = existing?.id ?? crypto.randomUUID();
	try {
		const accessTokenCiphertext = await encryptToken(accessToken, id, env.TOKEN_ENCRYPTION_KEY);
		await db
			.insert(connections)
			.values({
				id,
				provider: provider.id,
				externalId,
				institutionId: input.institutionId,
				institutionName: input.institutionName,
				accessTokenCiphertext,
				createdAt: new Date().toISOString(),
			})
			.onConflictDoUpdate({ target: connections.id, set: { accessTokenCiphertext } });
	} catch (error) {
		// Without a stored token we could never use or revoke this access, yet it would be billed.
		if (!existing) {
			await provider.removeConnection(accessToken).catch(() => {});
		}
		throw error;
	}
	return id;
}

export const connectionRoutes = new Hono<HonoEnv>()
	.get("/connections", async (c) => {
		return c.json<Array<ConnectionDto>>(await selectConnections(c.env));
	})
	.post("/connections/link-token", validate("json", linkTokenInput), async (c) => {
		return c.json({ linkToken: await createLinkToken(c.env, c.req.valid("json")) });
	})
	.post("/connections/exchange", validate("json", exchangeInput), async (c) => {
		const id = await saveConnection(c.env, c.req.valid("json"));
		const [connection] = await selectConnections(c.env).where(eq(connections.id, id));
		if (!connection) {
			throw new ApiError("internal", "The connection wasn't saved.");
		}
		return c.json<ConnectionDto>(connection, 201);
	})
	.post("/connections/:id/sync", async (c) => {
		const { id } = await findConnection(c.env, c.req.param("id"));
		const result = await syncConnection(createSyncContext(c.env), id);
		return c.json<SyncResultDto>({ results: [result] });
	})
	.delete("/connections/:id", async (c) => {
		const connection = await findConnection(c.env, c.req.param("id"));
		try {
			// Revoke first: once our token is gone, there's no way to end the bank's access from here.
			await getProvider(c.env, connection.provider).removeConnection(
				await readAccessToken(c.env, connection),
			);
		} catch (error) {
			if (c.req.query("force") !== "true") {
				throw error;
			}
			console.warn("connection deleted without revoking access", { connectionId: connection.id });
		}
		await createDb(c.env.DB).delete(connections).where(eq(connections.id, connection.id));
		return c.body(null, 204);
	});
