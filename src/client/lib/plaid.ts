import { z } from "zod";
import type { ExchangeInput } from "../../shared/contract.ts";

/** Browser side of Plaid Link: https://plaid.com/docs/link/web/ */

const SCRIPT_URL = "https://cdn.plaid.com/link/v2/stable/link-initialize.js";

interface PlaidHandler {
	open(): void;
	destroy(): void;
}

interface PlaidError {
	display_message: string | null;
}

interface PlaidApi {
	create(config: {
		token: string;
		receivedRedirectUri?: string;
		onSuccess: (
			publicToken: string,
			metadata: { institution: { name: string; institution_id: string } | null },
		) => void;
		onExit: (error: PlaidError | null) => void;
	}): PlaidHandler;
}

declare global {
	interface Window {
		Plaid?: PlaidApi;
	}
}

let loading: Promise<PlaidApi> | undefined;

function loadPlaid(): Promise<PlaidApi> {
	loading ??= new Promise<PlaidApi>((resolve, reject) => {
		const script = document.createElement("script");
		script.src = SCRIPT_URL;
		const fail = () => {
			// Let the next attempt start over.
			script.remove();
			loading = undefined;
			reject(new Error("Couldn't load Plaid. Check that nothing blocks cdn.plaid.com and retry."));
		};
		script.addEventListener("load", () => (window.Plaid ? resolve(window.Plaid) : fail()));
		script.addEventListener("error", fail);
		document.head.append(script);
	});
	return loading;
}

/** What to do once Link finishes. Survives the round trip to a bank's own sign-in page. */
const linkSession = z.object({
	token: z.string(),
	/** Set when repairing an existing connection. */
	connectionId: z.string().optional(),
	savedAt: z.number(),
});
export type LinkSession = z.infer<typeof linkSession>;

const SESSION_KEY = "plaid-link";
/** Link tokens last four hours for a new connection. */
const SESSION_MAX_AGE_MS = 4 * 60 * 60_000;

/** localStorage, because a bank's app can return to a different tab. */
export function saveLinkSession(input: Omit<LinkSession, "savedAt">): LinkSession {
	const session = { ...input, savedAt: Date.now() };
	localStorage.setItem(SESSION_KEY, JSON.stringify(session));
	return session;
}

export function clearLinkSession() {
	localStorage.removeItem(SESSION_KEY);
}

export function readLinkSession(): LinkSession | null {
	try {
		const session = linkSession.parse(JSON.parse(localStorage.getItem(SESSION_KEY) ?? "null"));
		return Date.now() - session.savedAt < SESSION_MAX_AGE_MS ? session : null;
	} catch {
		return null;
	}
}

/** Opens Link. Resolves with null when the user closes it without finishing. */
export async function openPlaidLink(
	token: string,
	receivedRedirectUri?: string,
): Promise<ExchangeInput | null> {
	const plaid = await loadPlaid();
	return new Promise((resolve, reject) => {
		const handler = plaid.create({
			token,
			receivedRedirectUri,
			onSuccess: (publicToken, { institution }) => {
				handler.destroy();
				resolve({
					publicToken,
					institutionId: institution?.institution_id ?? null,
					institutionName: institution?.name ?? "Unknown institution",
				});
			},
			onExit: (error) => {
				handler.destroy();
				if (error) {
					reject(
						new Error(error.display_message ?? "Plaid couldn't finish connecting. Try again."),
					);
				} else {
					resolve(null);
				}
			},
		});
		handler.open();
	});
}
