import { zValidator } from "@hono/zod-validator";
import type { ValidationTargets } from "hono";
import type { ZodType } from "zod";
import { ApiError } from "../http.ts";

/** zValidator, but failures become an errorDto like every other error. */
export function validate<T extends ZodType, Target extends keyof ValidationTargets>(
	target: Target,
	schema: T,
) {
	return zValidator(target, schema, (result) => {
		if (!result.success) {
			const issue = result.error.issues[0];
			const field = issue?.path.join(".");
			throw new ApiError(
				"bad_request",
				`${field ? `${field}: ` : ""}${issue?.message ?? "Invalid request."}`,
			);
		}
	});
}
