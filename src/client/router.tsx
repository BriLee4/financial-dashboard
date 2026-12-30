import type { QueryClient } from "@tanstack/react-query";
import { createBrowserRouter } from "react-router";
import type { LoaderFunctionArgs } from "react-router";
import { PageError } from "./components/error-boundary.tsx";
import { PageSkeleton, Shell } from "./components/shell.tsx";
import { PAGES, preloadData } from "./preload.ts";

/** Each page is its own chunk. Errors render inside the shell, so navigation keeps working. */
export function createRouter(client: QueryClient) {
	/** Runs while the page's code loads. Doesn't wait: every panel has its own loading state. */
	const loader = ({ request }: LoaderFunctionArgs) => {
		preloadData(client, new URL(request.url));
		return null;
	};
	return createBrowserRouter([
		{
			element: <Shell />,
			children: [
				{
					ErrorBoundary: PageError,
					HydrateFallback: PageSkeleton,
					children: [
						...Object.entries(PAGES).map(([path, { code }]) => ({
							path,
							lazy: code,
							loader,
							// A changed filter is the page's own business.
							shouldRevalidate: () => false,
						})),
						{ path: "*", lazy: () => import("./pages/not-found.tsx") },
					],
				},
			],
		},
	]);
}
