import type { QueryClient } from "@tanstack/react-query";
import {
	accountsQuery,
	budgetsQuery,
	cashFlowQuery,
	categoriesQuery,
	connectionsQuery,
	metaQuery,
	netWorthQuery,
	recurringQuery,
	rulesQuery,
	spendingQuery,
	summaryQuery,
	transactionsQuery,
} from "./api/queries.ts";

interface Page {
	/** Resolves to the module, whose `Component` export the router renders. */
	code: () => Promise<{ Component: () => React.ReactNode }>;
	/** Requests what the page shows when its address has no filters. */
	data?: (client: QueryClient) => void;
}

/** Without this, a page's requests would only start once its code has loaded and rendered. */
export const PAGES = {
	"/": {
		code: () => import("./pages/overview.tsx"),
		data(client) {
			void client.prefetchQuery(netWorthQuery("90d"));
			void client.prefetchQuery(cashFlowQuery(12));
			void client.prefetchQuery(budgetsQuery);
			void client.prefetchQuery(recurringQuery);
			void client.prefetchInfiniteQuery(transactionsQuery({}, 8));
			void client.prefetchQuery(accountsQuery);
			void client.prefetchQuery(categoriesQuery);
			void withThisMonth(client, (month) => {
				void client.prefetchQuery(summaryQuery(month));
				void client.prefetchQuery(spendingQuery(month));
			});
			ignoreFailure(import("./charts/net-worth-chart.tsx"));
			ignoreFailure(import("./charts/cash-flow-chart.tsx"));
		},
	},
	"/transactions": {
		code: () => import("./pages/transactions.tsx"),
		data(client) {
			void client.prefetchInfiniteQuery(transactionsQuery({}));
			void client.prefetchQuery(accountsQuery);
			void client.prefetchQuery(categoriesQuery);
		},
	},
	"/spending": {
		code: () => import("./pages/spending.tsx"),
		data(client) {
			void client.prefetchQuery(cashFlowQuery(12));
			void client.prefetchQuery(budgetsQuery);
			void client.prefetchQuery(accountsQuery);
			void client.prefetchQuery(categoriesQuery);
			void withThisMonth(client, (month) => {
				void client.prefetchQuery(summaryQuery(month));
				void client.prefetchQuery(spendingQuery(month));
				void client.prefetchInfiniteQuery(transactionsQuery({ month }));
			});
		},
	},
	"/recurring": {
		code: () => import("./pages/recurring.tsx"),
		data(client) {
			void client.prefetchQuery(recurringQuery);
			void client.prefetchQuery(categoriesQuery);
		},
	},
	"/accounts": {
		code: () => import("./pages/accounts.tsx"),
		data(client) {
			void client.prefetchQuery(accountsQuery);
			void client.prefetchQuery(connectionsQuery);
		},
	},
	"/settings": {
		code: () => import("./pages/settings.tsx"),
		data(client) {
			void client.prefetchQuery(rulesQuery);
			void client.prefetchQuery(categoriesQuery);
		},
	},
} satisfies Record<string, Page>;

/** The page asks for the same things again, and reports whatever fails. */
function ignoreFailure(loading: Promise<unknown>) {
	loading.catch(() => {});
}

async function withThisMonth(client: QueryClient, start: (month: string) => void) {
	await client.prefetchQuery(metaQuery);
	const meta = client.getQueryData(metaQuery.queryKey);
	if (meta) {
		start(meta.today.slice(0, 7));
	}
}

const isPage = (path: string): path is keyof typeof PAGES => Object.hasOwn(PAGES, path);

/** With filters in the address only the page knows what it needs, so its data waits for it. */
export function preloadData(client: QueryClient, { pathname, search }: URL): void {
	if (!search && isPage(pathname)) {
		PAGES[pathname].data(client);
	}
}

/** Loads a page as soon as a link to it is pointed at or focused, before the click. */
export function preloadLinkedPages(client: QueryClient): void {
	const preload = ({ target }: Event) => {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- These events only fire on elements.
		const link = (target as Element).closest("a");
		if (!link || link.origin !== location.origin || !isPage(link.pathname)) {
			return;
		}
		ignoreFailure(PAGES[link.pathname].code());
		preloadData(client, new URL(link.href));
	};
	document.addEventListener("pointerover", preload, { passive: true });
	document.addEventListener("focusin", preload);
}
