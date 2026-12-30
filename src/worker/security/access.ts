import { createMiddleware } from "hono/factory";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { AppEnv, HonoEnv } from "../env.ts";
import { ApiError } from "../http.ts";

type KeySet = ReturnType<typeof createRemoteJWKSet>;

/** Kept across requests so the signing keys aren't fetched every time. jose refetches on rotation. */
let cachedKeySet: { issuer: string; keys: KeySet } | null = null;

function keySetFor(issuer: string): KeySet {
	if (cachedKeySet?.issuer !== issuer) {
		cachedKeySet = {
			issuer,
			keys: createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer)),
		};
	}
	return cachedKeySet.keys;
}

/** The verified email, or an exception for any doubt at all. */
async function verifyAccessToken(env: AppEnv, token: string | undefined): Promise<string> {
	const { ACCESS_TEAM_DOMAIN: domain, ACCESS_AUD: audience, ACCESS_ALLOWED_EMAIL: allowed } = env;
	if (env.APP_MODE !== "private") {
		throw new Error("unknown mode");
	}
	if (!domain || !audience || !allowed) {
		throw new Error("Access is not configured");
	}
	if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain)) {
		throw new Error("bad team domain");
	}
	if (!token) {
		throw new Error("no token");
	}

	const issuer = `https://${domain}`;
	const { payload } = await jwtVerify(token, keySetFor(issuer), {
		issuer,
		audience,
		algorithms: ["RS256"],
		requiredClaims: ["exp", "email"],
		clockTolerance: 5,
	});
	const { email } = payload;
	if (typeof email !== "string" || email.toLowerCase() !== allowed.trim().toLowerCase()) {
		throw new Error("email not allowed");
	}
	return email;
}

/**
 * Demo mode is public. Private mode requires a token signed by Cloudflare Access for this app and
 * this user, so the Worker stays closed even if it's reachable without going through Access.
 */
export const requireAccess = createMiddleware<HonoEnv>(async (c, next) => {
	if (c.env.APP_MODE === "demo") {
		c.set("userEmail", null);
	} else {
		try {
			c.set("userEmail", await verifyAccessToken(c.env, c.req.header("Cf-Access-Jwt-Assertion")));
		} catch (error) {
			// The reason goes to the logs only; the caller learns nothing.
			console.warn("access denied", { reason: error instanceof Error ? error.name : "unknown" });
			throw new ApiError("unauthorized", "Sign in to continue.");
		}
	}
	await next();
});

/**
 * Access signs the user in with a cookie, which by default is also sent with requests that other
 * sites make. Browsers label every write with its origin; refuse those that aren't ours or aren't
 * labelled. Other sites can't see the answer to a read, but could time it: a search that finds
 * nothing is quicker. So private reads are refused when they're labelled as another site's.
 */
export const requireSameOrigin = createMiddleware<HonoEnv>(async (c, next) => {
	const site = c.req.header("Sec-Fetch-Site");
	const isRead = ["GET", "HEAD", "OPTIONS"].includes(c.req.method);
	const allowed = isRead
		? c.env.APP_MODE === "demo" ||
			!c.req.path.startsWith("/api/") ||
			(site !== "cross-site" && site !== "same-site")
		: site
			? site === "same-origin"
			: c.req.header("Origin") === new URL(c.req.url).origin;
	if (!allowed) {
		throw new ApiError("forbidden", "Cross-site requests aren't allowed.");
	}
	await next();
});
