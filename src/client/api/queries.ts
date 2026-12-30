import {
	hashKey,
	infiniteQueryOptions,
	keepPreviousData,
	queryOptions,
	useMutation,
	useQueryClient,
} from "@tanstack/react-query";
import type { InfiniteData, QueryClient } from "@tanstack/react-query";
import { z } from "zod";
import {
	accountDto,
	budgetDto,
	cashFlowDto,
	categoryDto,
	connectionDto,
	linkTokenDto,
	metaDto,
	netWorthDto,
	recurringDto,
	ruleDto,
	spendingDto,
	summaryDto,
	syncResultDto,
	transactionDto,
	transactionsPageDto,
} from "../../shared/contract.ts";
import type {
	ExchangeInput,
	LinkTokenInput,
	NetWorthRange,
	RuleInput,
	SyncResultDto,
	TransactionPatch,
	TransactionsPageDto,
	TransactionsQuery,
} from "../../shared/contract.ts";
import { ApiError, errorMessage, request, requestEmpty } from "./client.ts";

export type TransactionFilters = Pick<
	TransactionsQuery,
	"accountId" | "categoryId" | "month" | "search"
>;

const keys = {
	meta: ["meta"],
	accounts: ["accounts"],
	categories: ["categories"],
	summary: ["summary"],
	spending: ["spending"],
	cashFlow: ["cash-flow"],
	netWorth: ["net-worth"],
	recurring: ["recurring"],
	transactions: ["transactions"],
	rules: ["rules"],
	budgets: ["budgets"],
	connections: ["connections"],
} as const;

/** Everything that changes when a transaction's category or exclusion does. */
const LEDGER_KEYS = [
	keys.transactions,
	keys.summary,
	keys.spending,
	keys.cashFlow,
	keys.recurring,
] as const;

function invalidateLedger(client: QueryClient) {
	for (const queryKey of LEDGER_KEYS) {
		void client.invalidateQueries({ queryKey });
	}
}

export const metaQuery = queryOptions({
	queryKey: keys.meta,
	queryFn: ({ signal }) => request(metaDto, "/meta", { signal }),
});

export const accountsQuery = queryOptions({
	queryKey: keys.accounts,
	queryFn: ({ signal }) => request(z.array(accountDto), "/accounts", { signal }),
});

export const categoriesQuery = queryOptions({
	queryKey: keys.categories,
	queryFn: ({ signal }) => request(z.array(categoryDto), "/categories", { signal }),
	// The category set only changes with a deployment.
	staleTime: Infinity,
});

export const summaryQuery = (month: string) =>
	queryOptions({
		queryKey: [...keys.summary, month],
		queryFn: ({ signal }) => request(summaryDto, "/summary", { query: { month }, signal }),
		placeholderData: keepPreviousData,
	});

export const spendingQuery = (month: string) =>
	queryOptions({
		queryKey: [...keys.spending, month],
		queryFn: ({ signal }) => request(spendingDto, "/spending", { query: { month }, signal }),
		placeholderData: keepPreviousData,
	});

export const cashFlowQuery = (months: number) =>
	queryOptions({
		queryKey: [...keys.cashFlow, months],
		queryFn: ({ signal }) => request(cashFlowDto, "/cash-flow", { query: { months }, signal }),
	});

export const netWorthQuery = (range: NetWorthRange) =>
	queryOptions({
		queryKey: [...keys.netWorth, range],
		queryFn: ({ signal }) => request(netWorthDto, "/net-worth", { query: { range }, signal }),
		placeholderData: keepPreviousData,
	});

export const recurringQuery = queryOptions({
	queryKey: keys.recurring,
	queryFn: ({ signal }) => request(recurringDto, "/recurring", { signal }),
});

export const transactionsQuery = ({ search, ...filters }: TransactionFilters, limit = 50) => {
	const scope = [...keys.transactions, limit, filters];
	return infiniteQueryOptions({
		queryKey: [...scope, search ?? null],
		queryFn: ({ pageParam, signal }) =>
			request(transactionsPageDto, "/transactions", {
				query: { ...filters, search, limit, cursor: pageParam },
				signal,
			}),
		initialPageParam: undefined as string | undefined,
		getNextPageParam: (page) => page.nextCursor ?? undefined,
		// While a search is being typed, the last results stay. After any other change they could pass
		// for the new filter's.
		placeholderData: (previous, previousQuery) =>
			hashKey(previousQuery?.queryKey.slice(0, -1) ?? []) === hashKey(scope) ? previous : undefined,
	});
};

export const rulesQuery = queryOptions({
	queryKey: keys.rules,
	queryFn: ({ signal }) => request(z.array(ruleDto), "/rules", { signal }),
});

export const budgetsQuery = queryOptions({
	queryKey: keys.budgets,
	queryFn: ({ signal }) => request(z.array(budgetDto), "/budgets", { signal }),
});

export const connectionsQuery = queryOptions({
	queryKey: keys.connections,
	queryFn: ({ signal }) => request(z.array(connectionDto), "/connections", { signal }),
});

/**
 * A mutation that explains itself in read-only mode instead of making a request that must fail.
 * `onSuccess` starts refetches without waiting for them, so the result shows straight away.
 */
function useWrite<TInput, TResult>(
	write: (input: TInput) => Promise<TResult>,
	onSuccess: (client: QueryClient, result: TResult) => void,
) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (input: TInput) => {
			if (client.getQueryData(metaQuery.queryKey)?.readOnly) {
				throw new ApiError("demo_read_only", "The demo is read-only, so changes aren't saved.");
			}
			return write(input);
		},
		onSuccess: (result) => onSuccess(client, result),
	});
}

export function usePatchTransaction() {
	return useWrite(
		({ id, patch }: { id: string; patch: TransactionPatch }) =>
			request(transactionDto, `/transactions/${encodeURIComponent(id)}`, {
				method: "PATCH",
				body: patch,
			}),
		(client, updated) => {
			client.setQueriesData<InfiniteData<TransactionsPageDto>>(
				{ queryKey: keys.transactions },
				(data) =>
					data && {
						...data,
						pages: data.pages.map((page) => ({
							...page,
							items: page.items.map((item) => (item.id === updated.id ? updated : item)),
						})),
					},
			);
			invalidateLedger(client);
		},
	);
}

export function useCreateRule() {
	return useWrite(
		(rule: RuleInput) => request(ruleDto, "/rules", { method: "POST", body: rule }),
		(client) => {
			void client.invalidateQueries({ queryKey: keys.rules });
			invalidateLedger(client);
		},
	);
}

export function useDeleteRule() {
	return useWrite(
		(id: string) => requestEmpty(`/rules/${encodeURIComponent(id)}`, { method: "DELETE" }),
		(client) => {
			void client.invalidateQueries({ queryKey: keys.rules });
			invalidateLedger(client);
		},
	);
}

/** Null removes the budget. If one fails, saving the same changes again is harmless. */
export function useSaveBudgets() {
	const client = useQueryClient();
	return useWrite(
		async (changes: Array<{ categoryId: string; amountCents: number | null }>) => {
			try {
				for (const { categoryId, amountCents } of changes) {
					const path = `/budgets/${encodeURIComponent(categoryId)}`;
					await (amountCents === null
						? requestEmpty(path, { method: "DELETE" })
						: request(budgetDto, path, { method: "PUT", body: { amountCents } }));
				}
			} finally {
				// Even after a failure, because earlier changes were saved.
				void client.invalidateQueries({ queryKey: keys.budgets });
			}
		},
		() => {},
	);
}

type SyncResult = SyncResultDto["results"][number];

/** One request does a bounded amount of work, so a connection with a long history takes several. */
const MAX_SYNC_ROUNDS = 20;
/** A bank can need a minute or two to prepare a new connection's transactions. */
const SYNC_WAIT_MS = 10_000;

const syncOne = async (connectionId: string): Promise<SyncResult> => {
	const path = `/connections/${encodeURIComponent(connectionId)}/sync`;
	const [result] = (await request(syncResultDto, path, { method: "POST" })).results;
	if (!result) {
		throw new Error("The sync returned no result.");
	}
	return result;
};

function wait(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

/**
 * Repeats a connection's sync until nothing is left to fetch, adding up what changed. An error after
 * the first round ends up in the result, next to what arrived before it.
 */
async function finishSync(
	connectionId: string,
	onProgress: (added: number) => void,
): Promise<SyncResult> {
	let latest = await syncOne(connectionId);
	let total = latest;
	// Skipped means that the schedule is syncing it right now, which takes seconds.
	const isUnfinished = () => latest.status === "partial" || latest.status === "skipped";
	for (let round = 1; round < MAX_SYNC_ROUNDS && isUnfinished(); round++) {
		onProgress(total.added);
		if (latest.added + latest.modified + latest.removed === 0) {
			await wait(SYNC_WAIT_MS);
		}
		try {
			latest = await syncOne(connectionId);
		} catch (error) {
			return { ...total, status: "error", error: errorMessage(error) };
		}
		total = {
			...latest,
			added: total.added + latest.added,
			modified: total.modified + latest.modified,
			removed: total.removed + latest.removed,
		};
	}
	return total;
}

interface SyncInput {
	/** Null syncs every connection. */
	connectionId: string | null;
	/** Called with the transactions added so far each time a connection needs another round. */
	onProgress: (connectionId: string, added: number) => void;
}

/** Each connection gets its own requests, side by side, so a slow bank holds up no other. */
async function syncToCompletion({ connectionId, onProgress }: SyncInput) {
	const ids =
		connectionId === null
			? (await request(z.array(connectionDto), "/connections")).map(({ id }) => id)
			: [connectionId];
	const outcomes = await Promise.allSettled(
		ids.map((id) => finishSync(id, (added) => onProgress(id, added))),
	);
	const failed = outcomes.flatMap((o) => (o.status === "rejected" ? [o.reason as unknown] : []));
	if (failed.length > 0 && failed.length === ids.length) {
		throw failed[0];
	}
	return outcomes.map((outcome, i): SyncResult =>
		outcome.status === "fulfilled"
			? outcome.value
			: {
					connectionId: ids[i] ?? "",
					status: "error",
					added: 0,
					modified: 0,
					removed: 0,
					error: errorMessage(outcome.reason),
				},
	);
}

export function useSync() {
	const client = useQueryClient();
	return useWrite(
		async (input: SyncInput) => {
			try {
				return await syncToCompletion(input);
			} finally {
				// A sync can change anything, and one that failed may have saved part of it.
				void client.invalidateQueries();
			}
		},
		() => {},
	);
}

export function useDisconnect() {
	return useWrite(
		async ({ id, force }: { id: string; force: boolean }) => {
			try {
				await requestEmpty(`/connections/${encodeURIComponent(id)}`, {
					method: "DELETE",
					query: { force: force ? "true" : undefined },
				});
			} catch (error) {
				// Already gone, for example from another tab, so there's nothing left to do.
				if (!(error instanceof ApiError) || error.code !== "not_found") {
					throw error;
				}
			}
		},
		(client) => void client.invalidateQueries(),
	);
}

export function useLinkToken() {
	return useWrite(
		(input: LinkTokenInput) =>
			request(linkTokenDto, "/connections/link-token", { method: "POST", body: input }),
		() => {},
	);
}

export function useExchange() {
	return useWrite(
		(input: ExchangeInput) =>
			request(connectionDto, "/connections/exchange", { method: "POST", body: input }),
		(client, created) => {
			client.setQueryData(
				connectionsQuery.queryKey,
				(all) => all && [...all.filter((connection) => connection.id !== created.id), created],
			);
			void client.invalidateQueries();
		},
	);
}
