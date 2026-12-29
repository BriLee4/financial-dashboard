import { useQueryClient } from "@tanstack/react-query";
import { createContext, use, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { ExchangeInput, LinkTokenInput, SyncResultDto } from "../../shared/contract.ts";
import { ApiError, errorMessage } from "../api/client.ts";
import { connectionsQuery, useExchange, useLinkToken, useSync } from "../api/queries.ts";
import type { LinkSession } from "../lib/plaid.ts";
import { Sheet } from "./sheet.tsx";
import { useToast } from "./toast.tsx";
import { Button } from "./ui.tsx";

type SyncResults = SyncResultDto["results"];

/** One sync, from the click until every round is done. Several can run at once. */
interface Run {
	id: number;
	/** Null when it covers every connection. */
	connectionId: string | null;
	/** What it's waiting for, by connection ID. */
	notes: Readonly<Record<string, string>>;
}

interface DuplicateQuestion {
	institutionName: string;
	answer: (add: boolean) => void;
}

interface ConnectionActions {
	linking: boolean;
	syncing: boolean;
	syncingAll: boolean;
	/** Null when the connection isn't syncing. */
	progressOf: (connectionId: string) => string | null;
	sync: (connectionId: string | null) => Promise<void>;
	connect: (input: LinkTokenInput) => Promise<void>;
	/** After a bank's own sign-in page sends the browser back here. */
	resume: (returnUrl: string) => Promise<void>;
}

const ConnectionActionsContext = createContext<ConnectionActions | null>(null);

export function useConnectionActions(): ConnectionActions {
	const actions = use(ConnectionActionsContext);
	if (!actions) {
		throw new Error("useConnectionActions called outside its provider");
	}
	return actions;
}

/** Only needed to connect a bank, so it isn't part of the app's first download. */
async function loadPlaidModule() {
	try {
		return await import("../lib/plaid.ts");
	} catch {
		throw new Error("Couldn't load what's needed to connect a bank. Reload the page and retry.");
	}
}

type PlaidModule = Awaited<ReturnType<typeof loadPlaidModule>>;

function countTransactions(count: number): string {
	return `${count.toLocaleString("en-US")} transaction${count === 1 ? "" : "s"}`;
}

function describeSync(results: SyncResults, nameOf: (connectionId: string) => string): string {
	const added = results.reduce((sum, result) => sum + result.added, 0);
	if (added === 0 && results.length > 0 && results.every(({ status }) => status === "skipped")) {
		return "A sync is already running.";
	}
	const problems = results.flatMap(({ connectionId, status, error }) => {
		const name = nameOf(connectionId);
		switch (status) {
			case "error":
				return [`${name}: ${error ?? "The sync didn't finish. Try again later."}`];
			case "partial":
				return [`${name} hasn't sent everything yet, so sync again in a few minutes.`];
			case "skipped":
				return [`${name} is already syncing.`];
			default:
				return [];
		}
	});
	const summary = added > 0 ? [`Added ${countTransactions(added)}.`] : [];
	return [...summary, ...problems].join(" ") || "No new transactions.";
}

function DuplicateSheet({ institutionName, answer }: DuplicateQuestion) {
	return (
		<Sheet title={`Add ${institutionName} again?`} onClose={() => answer(false)}>
			<p>
				{institutionName} is already connected. Adding the same accounts again counts their balances
				and transactions twice.
			</p>
			<p className="text-ink-2">
				Continue only if this is a different login, or it has different accounts.
			</p>
			<div className="flex flex-wrap gap-2">
				<Button onClick={() => answer(false)}>Don’t add</Button>
				<Button variant="ghost" onClick={() => answer(true)}>
					Add anyway
				</Button>
			</div>
		</Sheet>
	);
}

/**
 * Connecting, repairing and syncing. These take minutes, so they live above the routes and carry on
 * while the user looks at other pages. Results are reported as toasts.
 */
export function ConnectionActionsProvider({ children }: { children: ReactNode }) {
	const toast = useToast();
	const client = useQueryClient();
	const { mutateAsync: createLinkToken } = useLinkToken();
	const { mutateAsync: exchange } = useExchange();
	const { mutateAsync: sync } = useSync();
	const [linking, setLinking] = useState(false);
	/** Set while asking whether to add an institution that is already connected. */
	const [duplicate, setDuplicate] = useState<DuplicateQuestion | null>(null);
	const [runs, setRuns] = useState<ReadonlyArray<Run>>([]);
	const nextRunId = useRef(0);

	const showError = (error: unknown) =>
		toast({
			// Errors from connecting are written for the user too.
			message:
				error instanceof ApiError || !(error instanceof Error)
					? errorMessage(error)
					: error.message,
		});

	const storedName = (connectionId: string) =>
		client
			.getQueryData(connectionsQuery.queryKey)
			?.find((connection) => connection.id === connectionId)?.institutionName;

	const runSync = async (connectionId: string | null, doneMessage?: string) => {
		const runId = nextRunId.current++;
		setRuns((all) => [...all, { id: runId, connectionId, notes: {} }]);
		const note = (id: string, text: string) =>
			setRuns((all) =>
				all.map((run) =>
					run.id === runId ? { ...run, notes: { ...run.notes, [id]: text } } : run,
				),
			);
		try {
			const results = await sync({
				connectionId,
				onProgress: (id, added) =>
					note(
						id,
						added > 0
							? `Fetching history: ${countTransactions(added)} so far\u2026`
							: "Waiting for the bank to send transactions. This can take a minute or two.",
					),
			});
			const finished = results.every(({ status }) => status === "ok");
			toast({
				message:
					(finished && doneMessage) || describeSync(results, (id) => storedName(id) ?? "The bank"),
			});
		} catch (error) {
			showError(error);
		} finally {
			setRuns((all) => all.filter((run) => run.id !== runId));
		}
	};

	/** Resolves with the new connection's ID, or null if the user decides against a duplicate. */
	const addConnection = async (linked: ExchangeInput): Promise<string | null> => {
		try {
			return (await exchange(linked)).id;
		} catch (error) {
			if (!(error instanceof ApiError) || error.code !== "already_connected") {
				throw error;
			}
		}
		const confirmed = await new Promise<boolean>((resolve) => {
			setDuplicate({ institutionName: linked.institutionName, answer: resolve });
		});
		setDuplicate(null);
		return confirmed ? (await exchange({ ...linked, allowDuplicate: true })).id : null;
	};

	/** Runs Plaid Link, then syncs in the background so another bank can be linked meanwhile. */
	const link = async (
		getSession: (plaid: PlaidModule) => LinkSession | Promise<LinkSession>,
		redirectUri?: string,
	) => {
		setLinking(true);
		try {
			const plaid = await loadPlaidModule();
			try {
				const { token, connectionId } = await getSession(plaid);
				const linked = await plaid.openPlaidLink(token, redirectUri);
				if (linked) {
					// A repaired connection keeps its access token, so there's nothing to exchange.
					const id = connectionId ?? (await addConnection(linked));
					if (id === null) {
						return;
					}
					// Plaid may leave the institution out of a repair.
					const name = (connectionId && storedName(connectionId)) || linked.institutionName;
					toast({ message: `${name} is connected.` });
					void runSync(id, `${name} is connected and up to date.`);
				}
			} finally {
				plaid.clearLinkSession();
			}
		} catch (error) {
			showError(error);
		} finally {
			setLinking(false);
		}
	};

	const syncingAll = runs.some((run) => run.connectionId === null);
	const actions: ConnectionActions = {
		linking,
		syncing: runs.length > 0,
		syncingAll,
		progressOf: (connectionId) =>
			runs.map((run) => run.notes[connectionId]).find((note) => note !== undefined) ??
			(syncingAll || runs.some((run) => run.connectionId === connectionId)
				? "Syncing\u2026"
				: null),
		sync: (connectionId) => runSync(connectionId),
		connect: (input) =>
			link(async (plaid) => {
				const { linkToken: token } = await createLinkToken(input);
				return plaid.saveLinkSession({ token, connectionId: input.connectionId });
			}),
		resume: (returnUrl) =>
			link((plaid) => {
				const session = plaid.readLinkSession();
				if (!session) {
					throw new Error("That bank sign-in has expired. Start connecting again.");
				}
				return session;
			}, returnUrl),
	};

	return (
		<ConnectionActionsContext value={actions}>
			{children}
			{duplicate && <DuplicateSheet {...duplicate} />}
		</ConnectionActionsContext>
	);
}
