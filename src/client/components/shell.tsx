import { useQuery } from "@tanstack/react-query";
import {
	ArrowUpRight,
	CalendarClock,
	ChartNoAxesColumn,
	Landmark,
	LayoutDashboard,
	Monitor,
	Moon,
	ReceiptText,
	Settings,
	Sun,
	TriangleAlert,
} from "lucide-react";
import { Suspense } from "react";
import { Link, NavLink, Outlet, ScrollRestoration, useNavigation } from "react-router";
import { categoriesQuery, connectionsQuery, metaQuery } from "../api/queries.ts";
import { useSessionExpired } from "../api/session.ts";
import { cx } from "../lib/cx.ts";
import { setTheme, useThemeChoice } from "../lib/theme.ts";
import type { ThemeChoice } from "../lib/theme.ts";
import { MetaProvider } from "./meta.tsx";
import { SyncedTime } from "./synced-time.tsx";
import { Button, ErrorState, IconButton, Segmented, Skeleton } from "./ui.tsx";

export const REPO_URL = "https://github.com/BriLee4/financial-dashboard";

const PAGES = [
	{ to: "/", label: "Overview", icon: LayoutDashboard },
	{ to: "/transactions", label: "Transactions", icon: ReceiptText },
	{ to: "/spending", label: "Spending", icon: ChartNoAxesColumn },
	{ to: "/recurring", label: "Recurring", icon: CalendarClock },
	{ to: "/accounts", label: "Accounts", icon: Landmark },
];

const THEMES = [
	{ value: "system", name: "System theme", icon: Monitor },
	{ value: "light", name: "Light theme", icon: Sun },
	{ value: "dark", name: "Dark theme", icon: Moon },
] as const;

export function ThemeToggle() {
	const choice = useThemeChoice();
	return (
		<Segmented<ThemeChoice>
			label="Theme"
			value={choice}
			onChange={setTheme}
			options={THEMES.map(({ value, name, icon: Icon }) => ({
				value,
				name,
				label: <Icon aria-hidden className="size-3.5" />,
			}))}
		/>
	);
}

function ThemeCycleButton() {
	const choice = useThemeChoice();
	const index = THEMES.findIndex((theme) => theme.value === choice);
	const current = THEMES[index] ?? THEMES[0];
	const next = THEMES[(index + 1) % THEMES.length] ?? THEMES[0];
	return (
		<IconButton
			label={`${current.name}. Switch to ${next.name.toLowerCase()}`}
			onClick={() => setTheme(next.value)}
		>
			<current.icon aria-hidden className="size-4.5" />
		</IconButton>
	);
}

function DemoBadge() {
	return (
		<a
			href={REPO_URL}
			target="_blank"
			rel="noreferrer"
			title="Every number here is made up. View the source on GitHub."
			className="inline-flex h-6 items-center gap-1 rounded-full border border-line-strong px-2.5 text-xs font-medium whitespace-nowrap text-ink-2 hover:bg-hover hover:text-ink"
		>
			<span>
				Demo<span className="max-sm:hidden"> data</span> · GitHub
			</span>
			<ArrowUpRight aria-hidden className="size-3" />
		</a>
	);
}

/** Says so on every page when a bank has stopped updating, because old figures look like new ones. */
function useBanksNeedingAttention(isPrivate: boolean): number {
	const { data = [] } = useQuery({ ...connectionsQuery, enabled: isPrivate });
	return data.filter((connection) => connection.status !== "active").length;
}

function AttentionLink({ banks }: { banks: number }) {
	return (
		<Link
			to="/accounts"
			className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium hover:underline"
		>
			<TriangleAlert aria-hidden className="size-3.5 shrink-0 text-warn-mark" />
			<span className="truncate">
				{banks} bank{banks === 1 ? " needs" : "s need"} attention
			</span>
		</Link>
	);
}

function SessionBanner() {
	return (
		<div
			role="alert"
			className="sticky top-12 z-10 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-b border-line-strong bg-surface px-4 py-2 lg:top-0"
		>
			<p className="flex items-center gap-2 font-medium">
				<TriangleAlert aria-hidden className="size-4 shrink-0 text-warn-mark" />
				Your session has expired. Reload to sign in again.
			</p>
			<Button variant="primary" onClick={() => window.location.reload()}>
				Reload
			</Button>
		</div>
	);
}

const sideLinkClass = ({ isActive }: { isActive: boolean }) =>
	cx(
		"flex h-9 items-center gap-2.5 rounded-md px-2.5 font-medium transition-colors",
		isActive ? "bg-track text-ink" : "text-ink-2 hover:bg-hover hover:text-ink",
	);

export function PageSkeleton() {
	return (
		<div role="status" className="flex flex-col gap-5">
			<span className="sr-only">Loading</span>
			<Skeleton className="h-7 w-40" />
			<Skeleton className="h-72 w-full" />
			<Skeleton className="h-72 w-full" />
		</div>
	);
}

export function Shell() {
	const metaResult = useQuery(metaQuery);
	const meta = metaResult.data;
	const banks = useBanksNeedingAttention(meta?.mode === "private");
	const sessionExpired = useSessionExpired();
	// Only watches: the pages that show category names request them.
	const categories = useQuery({ ...categoriesQuery, enabled: false });
	const navigating = useNavigation().state !== "idle";

	return (
		<div className="lg:pl-56">
			<a
				href="#main"
				className="sr-only z-50 rounded-md bg-ink px-3 py-2 text-surface focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
			>
				Skip to content
			</a>

			<header className="fixed inset-y-0 left-0 hidden w-56 flex-col border-r border-line bg-surface p-3 lg:flex">
				<p className="flex h-10 items-center px-2.5 font-semibold">Financial Dashboard</p>
				<nav aria-label="Main" className="mt-3 flex flex-col gap-0.5">
					{PAGES.map(({ to, label, icon: Icon }) => (
						<NavLink key={to} to={to} end={to === "/"} className={sideLinkClass}>
							<Icon aria-hidden className="size-4" />
							{label}
						</NavLink>
					))}
				</nav>
				<div className="mt-auto flex flex-col gap-3">
					<nav aria-label="Settings">
						<NavLink to="/settings" className={sideLinkClass}>
							<Settings aria-hidden className="size-4" />
							Settings
						</NavLink>
					</nav>
					<div className="flex flex-col items-start gap-3 border-t border-line px-2.5 pt-3 pb-1">
						{meta?.mode === "demo" && <DemoBadge />}
						{banks > 0 && <AttentionLink banks={banks} />}
						{meta && <SyncedTime at={meta.lastSyncedAt} className="truncate text-xs text-ink-2" />}
						<ThemeToggle />
					</div>
				</div>
			</header>

			<header className="sticky top-0 z-20 flex h-12 items-center gap-1 border-b border-line bg-surface pr-1.5 pl-4 lg:hidden">
				<div className="mr-auto flex min-w-0 items-center gap-3">
					{meta?.mode === "demo" && <DemoBadge />}
					{banks > 0 ? (
						<AttentionLink banks={banks} />
					) : (
						meta && <SyncedTime at={meta.lastSyncedAt} className="truncate text-xs text-ink-2" />
					)}
				</div>
				<ThemeCycleButton />
				<NavLink
					to="/settings"
					aria-label="Settings"
					className={({ isActive }) =>
						cx(
							"inline-flex size-9 items-center justify-center rounded-md hover:bg-hover",
							isActive ? "bg-track text-ink" : "text-ink-2",
						)
					}
				>
					<Settings aria-hidden className="size-4.5" />
				</NavLink>
			</header>

			{sessionExpired && <SessionBanner />}

			<main
				id="main"
				tabIndex={-1}
				aria-busy={navigating}
				className="mx-auto max-w-7xl px-3 pt-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] outline-none sm:px-6 lg:px-8 lg:pt-6 lg:pb-12"
			>
				{meta ? (
					<MetaProvider value={meta}>
						{/* Without them, categories have no names on any page. */}
						{categories.isLoadingError && !sessionExpired && (
							<div className="mb-4 rounded-lg border border-line bg-surface">
								<ErrorState error={categories.error} onRetry={() => void categories.refetch()} />
							</div>
						)}
						<Suspense fallback={<PageSkeleton />}>
							<Outlet />
						</Suspense>
					</MetaProvider>
				) : metaResult.isError ? (
					<ErrorState error={metaResult.error} onRetry={() => void metaResult.refetch()} />
				) : (
					<PageSkeleton />
				)}
			</main>

			<nav
				aria-label="Main"
				className="fixed inset-x-0 bottom-0 z-20 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden"
			>
				{PAGES.map(({ to, label, icon: Icon }) => (
					<NavLink
						key={to}
						to={to}
						end={to === "/"}
						className={({ isActive }) =>
							cx(
								"flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[0.6875rem] leading-none font-medium transition-colors",
								isActive ? "text-accent-ink" : "text-ink-2",
							)
						}
					>
						<Icon aria-hidden className="size-5" />
						{label}
					</NavLink>
				))}
			</nav>
			<ScrollRestoration />
		</div>
	);
}
