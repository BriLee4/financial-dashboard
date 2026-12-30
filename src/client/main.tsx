import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";
import { ApiError } from "./api/client.ts";
import { metaQuery } from "./api/queries.ts";
import { ConnectionActionsProvider } from "./components/connection-actions.tsx";
import { ToastProvider } from "./components/toast.tsx";
import { preloadLinkedPages } from "./preload.ts";
import { createRouter } from "./router.tsx";
import "./index.css";

const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			// Data changes when a sync runs or the user edits, and both invalidate explicitly.
			staleTime: 5 * 60_000,
			networkMode: "always",
			retry: (failures, error) =>
				failures < 2 &&
				error instanceof ApiError &&
				(error.code === "network" || error.code === "internal"),
		},
		mutations: { networkMode: "always" },
	},
});

// Every page needs this, so don't wait for the page's code to ask.
void queryClient.prefetchQuery(metaQuery);
const router = createRouter(queryClient);
preloadLinkedPages(queryClient);

const root = document.getElementById("root");
if (!root) {
	throw new Error("Missing #root");
}
createRoot(root).render(
	<StrictMode>
		<QueryClientProvider client={queryClient}>
			<ToastProvider>
				<ConnectionActionsProvider>
					<RouterProvider router={router} />
				</ConnectionActionsProvider>
			</ToastProvider>
		</QueryClientProvider>
	</StrictMode>,
);
