import { createBrowserRouter } from "react-router";
import { PageError } from "./components/error-boundary.tsx";
import { PageSkeleton, Shell } from "./components/shell.tsx";

/** Each page is its own chunk. Errors render inside the shell, so navigation keeps working. */
export const router = createBrowserRouter([
	{
		element: <Shell />,
		HydrateFallback: PageSkeleton,
		children: [
			{
				ErrorBoundary: PageError,
				children: [
					{ index: true, lazy: () => import("./pages/overview.tsx") },
					{ path: "transactions", lazy: () => import("./pages/transactions.tsx") },
					{ path: "spending", lazy: () => import("./pages/spending.tsx") },
					{ path: "recurring", lazy: () => import("./pages/recurring.tsx") },
					{ path: "accounts", lazy: () => import("./pages/accounts.tsx") },
					{ path: "settings", lazy: () => import("./pages/settings.tsx") },
					{ path: "*", lazy: () => import("./pages/not-found.tsx") },
				],
			},
		],
	},
]);
