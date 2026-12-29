import { useQueries } from "@tanstack/react-query";
import { Building2, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type {
	AccountDto,
	ConnectionDto,
	ExchangeInput,
	LinkTokenInput,
	SyncResultDto,
} from "../../shared/contract.ts";
import { ApiError, errorMessage } from "../api/client.ts";
import {
	accountsQuery,
	connectionsQuery,
	useDisconnect,
	useExchange,
	useLinkToken,
	useSync,
} from "../api/queries.ts";
import { useMeta } from "../components/meta.tsx";
import { Sheet } from "../components/sheet.tsx";
import { useToast } from "../components/toast.tsx";
import {
	Badge,
	Button,
	EmptyState,
	ErrorState,
	PageHeader,
	SkeletonRows,
} from "../components/ui.tsx";
import { accountLabel } from "../lib/accounts.ts";
import { formatMoney, formatTimeAgo, formatTimestamp } from "../lib/format.ts";
import type { LinkSession } from "../lib/plaid.ts";
import { clearLinkSession, openPlaidLink, readLinkSession, saveLinkSession } from "../lib/plaid.ts";

interface DuplicateQuestion {
	institutionName: string;
	answer: (add: boolean) => void;
}

type SyncResults = SyncResultDto["results"];

function describeSync(results: SyncResults): string {
	const failed = results.find((result) => result.status === "error");
	if (failed) {
		return failed.error ?? "The sync didn't finish. Try again later.";
	}
	if (results.length > 0 && results.every((result) => result.status === "skipped")) {
		return "A sync is already running.";
	}
	const added = results.reduce((sum, result) => sum + result.added, 0);
	const summary = added === 0 ? "No new transactions." : `Added ${countTransactions(added)}.`;
	return results.some((result) => result.status === "partial")
		? `${summary} The bank hasn't sent everything yet, so sync again in a few minutes.`
		: summary;
}

function countTransactions(count: number): string {
	return `${count.toLocaleString("en-US")} transaction${count === 1 ? "" : "s"}`;
}

/** Stands in for a connection's ID while all of them sync. */
const ALL = "all";

/** Connecting, repairing and syncing. Results are reported as toasts. */
function useConnectionActions() {
	const toast = useToast();
	const { mutateAsync: createLinkToken } = useLinkToken();
	const { mutateAsync: exchange } = useExchange();
	const { mutateAsync: sync } = useSync();
	const [linking, setLinking] = useState(false);
	/** Set while asking whether to add an institution that is already connected. */
	const [duplicate, setDuplicate] = useState<DuplicateQuestion | null>(null);
	/** What each running sync is doing, by connection ID. Several can run at once. */
	const [progress, setProgress] = useState<Readonly<Record<string, string>>>({});

	const showError = (error: unknown) =>
		toast({
			// Errors from the Plaid module are written for the user too.
			message:
				error instanceof ApiError || !(error instanceof Error)
					? errorMessage(error)
					: error.message,
		});

	const report = (id: string, text: string) =>
		setProgress((current) => ({ ...current, [id]: text }));

	const runSync = async (connectionId: string | null, doneMessage?: string) => {
		const own = connectionId ?? ALL;
		report(own, "Syncing\u2026");
		try {
			const results = await sync({
				connectionId,
				onProgress: (id, added) =>
					report(
						id,
						added > 0
							? `Fetching history: ${countTransactions(added)} so far\u2026`
							: "Waiting for the bank to send transactions. This can take a minute or two.",
					),
			});
			const finished = results.every(({ status }) => status === "ok");
			toast({ message: (finished && doneMessage) || describeSync(results) });
		} catch (error) {
			showError(error);
		} finally {
			setProgress((current) =>
				connectionId === null
					? {}
					: Object.fromEntries(Object.entries(current).filter(([id]) => id !== own)),
			);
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
	const link = async (getSession: () => Promise<LinkSession>, redirectUri?: string) => {
		setLinking(true);
		try {
			const { token, connectionId } = await getSession();
			const linked = await openPlaidLink(token, redirectUri);
			if (linked) {
				// A repaired connection keeps its access token, so there's nothing to exchange.
				const id = connectionId ?? (await addConnection(linked));
				if (id === null) {
					return;
				}
				toast({ message: `${linked.institutionName} is connected.` });
				void runSync(id, `${linked.institutionName} is connected and up to date.`);
			}
		} catch (error) {
			showError(error);
		} finally {
			clearLinkSession();
			setLinking(false);
		}
	};

	return {
		linking,
		duplicate,
		progress,
		sync: runSync,
		connect: (input: LinkTokenInput) =>
			link(async () => {
				const { linkToken: token } = await createLinkToken(input);
				return saveLinkSession({ token, connectionId: input.connectionId });
			}),
		/** After a bank's own sign-in page sends the browser back here. */
		resume: (returnUrl: string) =>
			link(async () => {
				const session = readLinkSession();
				if (!session) {
					throw new Error("That bank sign-in has expired. Start connecting again.");
				}
				return session;
			}, returnUrl),
	};
}

/** A line under the institution's name when its data is on the way. */
function syncNote(connection: ConnectionDto, progress: string | undefined): string | null {
	if (progress) {
		return progress;
	}
	if (connection.lastError) {
		return connection.lastError;
	}
	return connection.lastSyncedAt === null
		? "Transactions can take a few minutes to arrive after connecting. Sync to check again."
		: null;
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

function DisconnectSheet({
	connection,
	onClose,
}: {
	connection: ConnectionDto;
	onClose: () => void;
}) {
	const toast = useToast();
	const disconnect = useDisconnect();
	const remove = (force: boolean) =>
		disconnect.mutate(
			{ id: connection.id, force },
			{
				onSuccess: () => {
					toast({ message: `${connection.institutionName} disconnected.` });
					onClose();
				},
			},
		);
	return (
		<Sheet title={`Disconnect ${connection.institutionName}?`} onClose={onClose}>
			<p>
				This removes {connection.accountCount} account{connection.accountCount === 1 ? "" : "s"},
				including all transactions, notes and balance history. It can’t be undone.
			</p>
			<p className="text-ink-2">
				To fix a sign-in problem, use Reconnect instead. It keeps everything.
			</p>
			{disconnect.isError && (
				<div role="alert" className="flex flex-col items-start gap-2">
					<p>{errorMessage(disconnect.error)}</p>
					<p className="text-ink-2">
						If trying again doesn’t help, you can remove the data here without ending the bank’s
						access. Then end it on the bank’s website, under connected apps.
					</p>
					<Button disabled={disconnect.isPending} onClick={() => remove(true)}>
						Remove without ending access
					</Button>
				</div>
			)}
			<div className="flex flex-wrap gap-2">
				<Button variant="danger" disabled={disconnect.isPending} onClick={() => remove(false)}>
					{disconnect.isPending ? "Disconnecting\u2026" : "Disconnect"}
				</Button>
				<Button onClick={onClose}>Cancel</Button>
			</div>
		</Sheet>
	);
}

const STATUS = {
	active: null,
	needs_reauth: { badge: "Sign-in needed", tone: "warn" },
	error: { badge: "Sync failed", tone: "bad" },
} as const;

function AccountRow({ account }: { account: AccountDto }) {
	return (
		<li className="flex items-center justify-between gap-4 px-4 py-2">
			<div className="min-w-0">
				<Link
					to={`/transactions?account=${encodeURIComponent(account.id)}`}
					className="block truncate font-medium hover:underline"
				>
					{accountLabel(account)}
				</Link>
				<p className="text-xs text-ink-2 first-letter:uppercase">
					{account.subtype ?? account.type}
				</p>
			</div>
			<div className="text-right whitespace-nowrap tabular-nums">
				<p className="font-medium">
					{formatMoney(account.balanceCents, { currency: account.currency })}
				</p>
				{account.availableCents !== null && account.availableCents !== account.balanceCents && (
					<p className="text-xs text-ink-2">
						{formatMoney(account.availableCents, { currency: account.currency })} available
					</p>
				)}
			</div>
		</li>
	);
}

export function Component() {
	const { readOnly } = useMeta();
	const navigate = useNavigate();
	const [params] = useSearchParams();
	const [disconnecting, setDisconnecting] = useState<ConnectionDto | null>(null);
	const actions = useConnectionActions();
	const noteId = useId();
	const [accounts, connections] = useQueries({ queries: [accountsQuery, connectionsQuery] });

	const resume = useRef(actions.resume);
	const resumed = useRef(false);
	const returnedFromBank = params.has("oauth_state_id");
	useEffect(() => {
		if (returnedFromBank && !resumed.current) {
			resumed.current = true;
			const returnUrl = window.location.href;
			// Clear the one-time state first, so a reload doesn't replay it.
			void navigate("/accounts", { replace: true });
			void resume.current(returnUrl);
		}
	}, [returnedFromBank, navigate]);

	const failed = [accounts, connections].find((query) => query.isError && !query.data);
	const syncingAll = ALL in actions.progress;
	const syncing = Object.keys(actions.progress).length > 0;
	const describedBy = readOnly ? noteId : undefined;

	return (
		<div className="flex flex-col gap-4">
			<PageHeader title="Accounts">
				<div className="flex flex-wrap gap-2">
					<Button
						aria-describedby={describedBy}
						disabled={readOnly || syncing || !connections.data?.length}
						onClick={() => void actions.sync(null)}
					>
						<RefreshCw aria-hidden className={syncingAll ? "size-4 animate-spin" : "size-4"} />
						{syncingAll ? "Syncing\u2026" : "Sync all"}
					</Button>
					<Button
						aria-describedby={describedBy}
						disabled={readOnly || actions.linking}
						onClick={() => void actions.connect({ kind: "banking" })}
					>
						<Plus aria-hidden className="size-4" />
						Bank or card
					</Button>
					<Button
						aria-describedby={describedBy}
						disabled={readOnly || actions.linking}
						onClick={() => void actions.connect({ kind: "investments" })}
					>
						<Plus aria-hidden className="size-4" />
						Investments
					</Button>
				</div>
			</PageHeader>

			{readOnly && (
				<p id={noteId} className="rounded-lg border border-line bg-surface px-4 py-3 text-ink-2">
					Connecting and syncing are turned off in the demo. In the private app, these buttons link
					real accounts through Plaid.
				</p>
			)}

			{failed ? (
				<ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
			) : !accounts.data || !connections.data ? (
				<SkeletonRows rows={10} />
			) : connections.data.length === 0 ? (
				<EmptyState>
					<Building2 aria-hidden className="mx-auto mb-3 size-6" />
					Nothing connected yet. Add a bank or card to get started.
				</EmptyState>
			) : (
				<div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
					{connections.data.map((connection) => {
						const status = STATUS[connection.status];
						const own = accounts.data.filter((account) => account.connectionId === connection.id);
						const progress = actions.progress[connection.id];
						const busy = syncingAll || progress !== undefined;
						const note = syncNote(connection, progress);
						return (
							<section
								key={connection.id}
								aria-label={connection.institutionName}
								className="min-w-0 rounded-lg border border-line bg-surface"
							>
								<header className="px-4 pt-3 pb-2">
									<div className="flex flex-wrap items-center gap-x-2 gap-y-1">
										<h2 className="font-semibold">{connection.institutionName}</h2>
										{status && <Badge tone={status.tone}>{status.badge}</Badge>}
									</div>
									<p className="text-xs text-ink-2">
										{connection.lastSyncedAt ? (
											<time
												dateTime={connection.lastSyncedAt}
												title={formatTimestamp(connection.lastSyncedAt)}
											>
												Synced {formatTimeAgo(connection.lastSyncedAt)}
											</time>
										) : (
											"Not synced yet"
										)}
									</p>
									<p role="status" className={note ? "mt-1" : "sr-only"}>
										{note}
									</p>
								</header>
								<ul className="divide-y divide-line border-y border-line">
									{own.map((account) => (
										<AccountRow key={account.id} account={account} />
									))}
									{own.length === 0 && (
										<li className="px-4 py-3 text-ink-2">Accounts appear after the first sync.</li>
									)}
								</ul>
								<div className="flex flex-wrap gap-1 p-2">
									<Button
										variant="ghost"
										aria-label={`Sync now: ${connection.institutionName}`}
										aria-describedby={describedBy}
										disabled={readOnly || busy}
										onClick={() => void actions.sync(connection.id)}
									>
										{busy ? "Syncing\u2026" : "Sync now"}
									</Button>
									<Button
										variant={connection.status === "needs_reauth" ? "secondary" : "ghost"}
										aria-label={`Reconnect ${connection.institutionName}`}
										aria-describedby={describedBy}
										disabled={readOnly || busy || actions.linking}
										onClick={() => void actions.connect({ connectionId: connection.id })}
									>
										Reconnect
									</Button>
									<Button
										variant="ghost"
										className="ml-auto"
										aria-label={`Disconnect ${connection.institutionName}`}
										aria-describedby={describedBy}
										disabled={readOnly || busy}
										onClick={() => setDisconnecting(connection)}
									>
										Disconnect
									</Button>
								</div>
							</section>
						);
					})}
				</div>
			)}
			{actions.duplicate && <DuplicateSheet {...actions.duplicate} />}
			{disconnecting && (
				<DisconnectSheet connection={disconnecting} onClose={() => setDisconnecting(null)} />
			)}
		</div>
	);
}
