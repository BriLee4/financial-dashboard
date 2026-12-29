import type { z } from "zod";
import { config } from "zod";
import { errorDto } from "../../shared/contract.ts";
import type { ErrorDto } from "../../shared/contract.ts";
import { markSessionExpired } from "./session.ts";

// zod compiles parsers with `new Function`, which the production CSP blocks.
config({ jitless: true });

export class ApiError extends Error {
	constructor(
		readonly code: ErrorDto["error"]["code"] | "network" | "session_expired" | "bad_response",
		message: string,
	) {
		super(message);
	}
}

interface RequestOptions {
	method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	query?: Record<string, string | number | undefined>;
	body?: unknown;
	signal?: AbortSignal;
}

async function send(path: string, { method = "GET", query, body, signal }: RequestOptions) {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(query ?? {})) {
		if (value !== undefined && value !== "") {
			params.set(key, String(value));
		}
	}
	const suffix = params.size > 0 ? `?${params}` : "";

	let response: Response;
	try {
		response = await fetch(`/api${path}${suffix}`, {
			method,
			signal,
			headers: {
				// Cloudflare Access answers 401 instead of redirecting to its login page.
				"X-Requested-With": "XMLHttpRequest",
				...(body !== undefined && { "Content-Type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	} catch (error) {
		if (signal?.aborted) {
			throw error;
		}
		throw new ApiError("network", "Couldn't reach the server. Check your connection and retry.");
	}
	if (response.ok) {
		return response;
	}
	// From Cloudflare Access, or from the Worker when Access let through an expired token.
	if (response.status === 401) {
		markSessionExpired();
		throw new ApiError("session_expired", "Your session has expired. Reload the page to sign in.");
	}
	const parsed = errorDto.safeParse(await response.json().catch(() => null));
	if (parsed.success) {
		throw new ApiError(parsed.data.error.code, parsed.data.error.message);
	}
	throw new ApiError("internal", `The server returned an error (${response.status}).`);
}

/** Calls the API and validates the response against its contract schema. */
export async function request<T extends z.ZodType>(
	schema: T,
	path: string,
	options: RequestOptions = {},
): Promise<z.output<T>> {
	const response = await send(path, options);
	const parsed = schema.safeParse(await response.json().catch(() => null));
	if (!parsed.success) {
		throw new ApiError("bad_response", "The server sent data this page doesn't understand.");
	}
	return parsed.data;
}

/** For endpoints that answer 204. */
export async function requestEmpty(path: string, options: RequestOptions): Promise<void> {
	await send(path, options);
}

export function errorMessage(error: unknown): string {
	return error instanceof ApiError ? error.message : "Something went wrong.";
}
