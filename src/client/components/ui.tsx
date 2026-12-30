import type { UseQueryResult } from "@tanstack/react-query";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { useId } from "react";
import type { ComponentProps, ReactNode } from "react";
import { ApiError, errorMessage } from "../api/client.ts";
import { cx } from "../lib/cx.ts";

const BUTTON_VARIANTS = {
	primary: "bg-ink text-surface hover:opacity-85",
	secondary: "border border-line-strong bg-surface text-ink hover:bg-hover",
	ghost: "text-ink-2 hover:bg-hover hover:text-ink",
	danger: "border border-bad/50 bg-surface text-bad hover:bg-bad/10",
};

export function buttonClass(variant: keyof typeof BUTTON_VARIANTS = "secondary") {
	return cx(
		"inline-flex h-9 items-center justify-center gap-1.5 rounded-md px-3 text-sm font-medium whitespace-nowrap transition enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50",
		BUTTON_VARIANTS[variant],
	);
}

export function Button({
	variant,
	className,
	...props
}: ComponentProps<"button"> & { variant?: keyof typeof BUTTON_VARIANTS }) {
	return <button type="button" className={cx(buttonClass(variant), className)} {...props} />;
}

/** An icon-only button. `label` is required because the icon says nothing to a screen reader. */
export function IconButton({
	label,
	className,
	...props
}: ComponentProps<"button"> & { label: string }) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			className={cx(
				"inline-flex size-9 shrink-0 items-center justify-center rounded-md text-ink-2 transition enabled:active:scale-[0.92] hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-not-allowed aria-disabled:opacity-40",
				className,
			)}
			{...props}
		/>
	);
}

export function Select({
	className,
	compact = false,
	...props
}: ComponentProps<"select"> & { compact?: boolean }) {
	return (
		<span className={cx("relative inline-flex min-w-0", className)}>
			<select
				className={cx(
					"w-full min-w-0 appearance-none truncate rounded-md border bg-surface text-ink disabled:cursor-not-allowed disabled:opacity-60",
					compact
						? "h-8 border-transparent pr-6 pl-2 text-ink-2 hover:border-line-strong hover:text-ink"
						: "h-9 border-line-strong pr-8 pl-3 hover:bg-hover",
				)}
				{...props}
			/>
			<ChevronDown
				aria-hidden
				className={cx(
					"pointer-events-none absolute top-1/2 size-3.5 -translate-y-1/2 text-ink-2",
					compact ? "right-1.5" : "right-2.5",
				)}
			/>
		</span>
	);
}

/** A small set of mutually exclusive options, built on radio inputs for keyboard support. */
export function Segmented<T extends string>({
	label,
	options,
	value,
	onChange,
}: {
	label: string;
	options: ReadonlyArray<{ value: T; label: ReactNode; name?: string }>;
	value: T;
	onChange: (value: T) => void;
}) {
	const name = useId();
	return (
		<fieldset className="inline-flex shrink-0 rounded-md bg-track p-0.5">
			<legend className="sr-only">{label}</legend>
			{options.map((option) => (
				<label
					key={option.value}
					title={option.name}
					// The taller area for fingers is only felt, not seen.
					className="relative flex h-7 min-w-9 cursor-pointer items-center justify-center rounded px-2 text-xs font-medium text-ink-2 transition-colors hover:text-ink has-checked:bg-thumb has-checked:text-ink has-checked:shadow-sm has-focus-visible:outline-2 has-focus-visible:outline-accent pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2"
				>
					<input
						type="radio"
						name={name}
						className="absolute inset-0 cursor-pointer opacity-0"
						checked={option.value === value}
						onChange={() => onChange(option.value)}
						aria-label={option.name}
					/>
					{option.label}
				</label>
			))}
		</fieldset>
	);
}

export function Badge({
	tone = "neutral",
	children,
}: {
	tone?: "neutral" | "warn" | "bad";
	children: ReactNode;
}) {
	return (
		<span
			className={cx(
				"inline-flex items-center gap-1 rounded border px-1.5 text-xs leading-5 whitespace-nowrap",
				tone === "neutral" && "border-line text-ink-2",
				tone === "warn" && "border-warn-mark/50 text-ink",
				tone === "bad" && "border-bad/50 text-bad",
			)}
		>
			{tone !== "neutral" && (
				<TriangleAlert
					aria-hidden
					className={cx("size-3", tone === "warn" ? "text-warn-mark" : "text-bad")}
				/>
			)}
			{children}
		</span>
	);
}

export function Panel({
	title,
	description,
	actions,
	className,
	flush = false,
	children,
}: {
	title: string;
	description?: ReactNode;
	actions?: ReactNode;
	className?: string;
	/** Let rows run to the panel's edges. */
	flush?: boolean;
	children: ReactNode;
}) {
	const id = useId();
	return (
		<section
			aria-labelledby={id}
			className={cx("flex min-w-0 flex-col rounded-lg border border-line bg-surface", className)}
		>
			<header className="flex min-h-13 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 pt-3 pb-2">
				<div className="min-w-0">
					<h2 id={id} className="text-sm font-semibold">
						{title}
					</h2>
					{description && <p className="text-xs text-ink-2">{description}</p>}
				</div>
				{actions}
			</header>
			<div className={cx("min-w-0 flex-1", flush ? "pb-1" : "px-4 pb-4")}>{children}</div>
		</section>
	);
}

export function PageHeader({
	title,
	description,
	children,
}: {
	title: string;
	description?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
			<title>{`${title} · Financial Dashboard`}</title>
			<div>
				<h1 className="text-xl font-semibold">{title}</h1>
				{description && <p className="text-ink-2">{description}</p>}
			</div>
			{children}
		</header>
	);
}

export function Skeleton({ className }: { className?: string }) {
	return <div aria-hidden className={cx("animate-pulse rounded bg-track", className)} />;
}

export function SkeletonRows({ rows, className }: { rows: number; className?: string }) {
	return (
		<div className={cx("flex flex-col gap-3 py-2", className)}>
			{Array.from({ length: rows }, (_, index) => (
				<div key={index} className="flex h-6 items-center justify-between gap-6">
					<Skeleton className="h-3.5 w-2/5" />
					<Skeleton className="h-3.5 w-16" />
				</div>
			))}
		</div>
	);
}

export function EmptyState({ children }: { children: ReactNode }) {
	return <div className="px-4 py-8 text-center text-ink-2">{children}</div>;
}

/** The shell's banner explains an expired session, so nothing else needs to. */
const isSessionError = (error: unknown) =>
	error instanceof ApiError && error.code === "session_expired";

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
	if (isSessionError(error)) {
		return <EmptyState>Not loaded, because you’re signed out.</EmptyState>;
	}
	return (
		<div role="alert" className="flex flex-col items-center gap-3 px-4 py-8 text-center">
			<p className="flex items-start gap-2">
				<TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-bad" />
				{errorMessage(error)}
			</p>
			<Button onClick={onRetry}>Retry</Button>
		</div>
	);
}

/** Shown above data that's still there although the latest request for it failed. */
export function RefreshError({ query }: { query: UseQueryResult<unknown> }) {
	if (!query.isRefetchError || isSessionError(query.error)) {
		return null;
	}
	return (
		<p className="pb-2 text-center text-xs text-ink-2">
			Couldn’t refresh, so this may be out of date.{" "}
			<button
				type="button"
				className="font-medium text-accent-ink hover:underline"
				onClick={() => void query.refetch()}
			>
				Retry
			</button>
		</p>
	);
}

/** Renders a query's loading, error, empty and loaded states. */
export function QueryView<T>({
	query,
	skeleton,
	previous = "hidden",
	empty,
	children,
}: {
	query: UseQueryResult<T>;
	skeleton: ReactNode;
	/**
	 * What happens to placeholder data, kept from the previous month or range, while the new one
	 * loads. Figures that would pass for the new month's are hidden: they only hold the space, so the
	 * layout doesn't jump.
	 */
	previous?: "hidden" | "dimmed";
	/** Return a message when there's nothing to show. */
	empty?: (data: T) => ReactNode;
	children: (data: T) => ReactNode;
}) {
	if (query.data === undefined) {
		return query.isError ? (
			<ErrorState error={query.error} onRetry={() => void query.refetch()} />
		) : (
			<div role="status">
				<span className="sr-only">Loading</span>
				{skeleton}
			</div>
		);
	}
	const message = empty?.(query.data);
	const content = message ? <EmptyState>{message}</EmptyState> : children(query.data);
	if (query.isPlaceholderData && previous === "hidden") {
		return (
			<div
				role="status"
				className="grid grid-cols-[minmax(0,1fr)] [&>*]:col-start-1 [&>*]:row-start-1"
			>
				<span className="sr-only">Loading</span>
				<div>{skeleton}</div>
				<div className="invisible">{content}</div>
			</div>
		);
	}
	return (
		<div
			aria-busy={query.isPlaceholderData}
			className={cx(
				"relative animate-appear transition-opacity",
				query.isPlaceholderData && "opacity-50",
			)}
		>
			<RefreshError query={query} />
			{content}
		</div>
	);
}
