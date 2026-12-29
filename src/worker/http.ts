import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ErrorDto } from "../shared/contract.ts";

type ErrorCode = ErrorDto["error"]["code"];

const STATUS: Record<ErrorCode, ContentfulStatusCode> = {
	bad_request: 400,
	unauthorized: 401,
	forbidden: 403,
	not_found: 404,
	already_connected: 409,
	demo_read_only: 403,
	provider_error: 502,
	internal: 500,
};

/** Throw from any handler; app.onError turns it into an errorDto response. */
export class ApiError extends Error {
	readonly status: ContentfulStatusCode;
	constructor(
		readonly code: ErrorCode,
		message: string,
	) {
		super(message);
		this.status = STATUS[code];
	}
}
