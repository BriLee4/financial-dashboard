import { useQueries } from "@tanstack/react-query";
import { Building2, Plus, RefreshCw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { AccountDto, ConnectionDto } from "../../shared/contract.ts";
import { ApiError, errorMessage } from "../api/client.ts";
import { accountsQuery, connectionsQuery, useDisconnect } from "../api/queries.ts";
import { useConnectionActions } from "../components/connection-actions.tsx";
import { useMeta } from "../components/meta.tsx";
import { Sheet, useIsOpen } from "../components/sheet.tsx";
import { SyncedTime } from "../components/synced-time.tsx";
import { useToast } from "../components/toast.tsx";
import {
	Badge,
	Button,
	EmptyState,
	ErrorState,
	PageHeader,
	RefreshError,
	SkeletonRows,
} from "../components/ui.tsx";
import { accountLabel } from "../lib/accounts.ts";
import { formatMoney } from "../lib/format.ts";

/** A line under the institution's name when its data is on the way. */
function syncNote(connection: ConnectionDto, progress: string | null): string | null {
	if (progress) {
		return progress;
	}
	if (connection.lastError) {
		return connection.lastError;
	}
	if (connection.importing) {
		return "Still fetching transactions. This carries on by itself, even with the app closed.";
	}
	return connection.lastSyncedAt === null
		? "Transactions can take a few minutes to arrive after connecting."
		: null;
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
	const isOpen = useIsOpen();
	const remove = async (force: boolean) => {
		try {
			await disconnect.mutateAsync({ id: connection.id, force });
			toast({ message: `${connection.institutionName} disconnected.` });
			if (isOpen.current) {
				onClose();
			}
		} catch (error) {
			// An open sheet shows it below.
			if (!isOpen.current) {
				toast({ message: errorMessage(error) });
			}
		}
	};
	// Only when the bank refuses. For anything else, removing the data here would leave the bank's
	// access in place for no reason.
	const canForce =
		disconnect.error instanceof ApiError && disconnect.error.code === "provider_error";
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
					{canForce && (
						<>
							<p className="text-ink-2">
								If trying again doesn’t help, you can remove the data here without ending the bank’s
								access. Then end it on the bank’s website, under connected apps.
							</p>
							<Button disabled={disconnect.isPending} onClick={() => void remove(true)}>
								Remove without ending access
							</Button>
						</>
					)}
				</div>
			)}
			<div className="flex flex-wrap gap-2">
				<Button variant="danger" disabled={disconnect.isPending} onClick={() => void remove(false)}>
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
	const { syncing, syncingAll } = actions;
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

			<RefreshError query={accounts.isRefetchError ? accounts : connections} />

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
						const progress = actions.progressOf(connection.id);
						const busy = progress !== null;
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
										<SyncedTime at={connection.lastSyncedAt} />
									</p>
									<p role="status" className={note ? "mt-1" : "sr-only"}>
										{note}
									</p>
								</header>
								<ul className="divide-y divide-line border-t border-line">
									{own.map((account) => (
										<AccountRow key={account.id} account={account} />
									))}
									{own.length === 0 && (
										<li className="px-4 py-3 text-ink-2">Accounts appear after the first sync.</li>
									)}
								</ul>
								{/* In the demo, the disabled buttons at the top already make the point. */}
								{!readOnly && (
									<div className="flex flex-wrap gap-1 border-t border-line p-2">
										<Button
											variant="ghost"
											aria-label={`Sync now: ${connection.institutionName}`}
											disabled={busy}
											onClick={() => void actions.sync(connection.id)}
										>
											{busy ? "Syncing\u2026" : "Sync now"}
										</Button>
										<Button
											variant={connection.status === "needs_reauth" ? "secondary" : "ghost"}
											aria-label={`Reconnect ${connection.institutionName}`}
											disabled={busy || actions.linking}
											onClick={() => void actions.connect({ connectionId: connection.id })}
										>
											Reconnect
										</Button>
										<Button
											variant="ghost"
											className="ml-auto"
											aria-label={`Disconnect ${connection.institutionName}`}
											disabled={busy}
											onClick={() => setDisconnecting(connection)}
										>
											Disconnect
										</Button>
									</div>
								)}
							</section>
						);
					})}
				</div>
			)}
			{disconnecting && (
				<DisconnectSheet connection={disconnecting} onClose={() => setDisconnecting(null)} />
			)}
		</div>
	);
}
