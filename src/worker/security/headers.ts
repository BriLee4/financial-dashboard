import { secureHeaders } from "hono/secure-headers";

declare global {
	interface ImportMeta {
		/** Filled in by Vite. */
		readonly env: { readonly DEV: boolean };
	}
}

/**
 * Headers for everything the Worker serves. Demo static files bypass the Worker, so
 * public/_headers holds the equivalent for them.
 *
 * `dev` relaxes the CSP for Vite, which injects inline scripts and uses a WebSocket.
 */
export function securityHeaders({ dev }: { dev: boolean }) {
	return secureHeaders({
		contentSecurityPolicy: {
			defaultSrc: ["'self'"],
			scriptSrc: ["'self'", "https://cdn.plaid.com", ...(dev ? ["'unsafe-inline'"] : [])],
			// Charts and Plaid Link set inline styles.
			styleSrc: ["'self'", "'unsafe-inline'"],
			imgSrc: ["'self'", "data:"],
			connectSrc: ["'self'", "https://*.plaid.com", ...(dev ? ["ws:"] : [])],
			frameSrc: ["https://cdn.plaid.com"],
			objectSrc: ["'none'"],
			baseUri: ["'none'"],
			formAction: ["'self'"],
			frameAncestors: ["'none'"],
		},
		xFrameOptions: "DENY",
		// Banks that use OAuth open in a popup that reports back to Plaid Link.
		crossOriginOpenerPolicy: "same-origin-allow-popups",
		referrerPolicy: "strict-origin-when-cross-origin",
		permissionsPolicy: { camera: [], geolocation: [], microphone: [] },
	});
}
