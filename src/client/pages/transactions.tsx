import { useQuery } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { isoMonth } from "../../shared/contract.ts";
import { accountsQuery } from "../api/queries.ts";
import { CategorySelect } from "../components/category-select.tsx";
import { useMeta } from "../components/meta.tsx";
import { TransactionList } from "../components/transaction-list.tsx";
import { Button, PageHeader, Select } from "../components/ui.tsx";
import { accountLabel } from "../lib/accounts.ts";
import { addMonths, formatDate } from "../lib/format.ts";

type FilterName = "month" | "account" | "category" | "search";
const MONTHS_OFFERED = 24;
const SEARCH_DELAY_MS = 300;

/** Typing updates the URL after a pause; a URL change from elsewhere updates the field. */
function SearchField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
	const [text, setText] = useState(value);
	const [seen, setSeen] = useState(value);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	// The timer must use the filters as they are when it fires, not as they were at the keystroke.
	const latestOnChange = useRef(onChange);
	useEffect(() => {
		latestOnChange.current = onChange;
	}, [onChange]);

	const field = useRef<HTMLInputElement>(null);
	useEffect(() => {
		const focusOnSlash = (event: KeyboardEvent) => {
			const typing = document.activeElement?.closest(
				"input:not([type=radio]), textarea, select, dialog",
			);
			if (event.key === "/" && !event.ctrlKey && !event.metaKey && !event.altKey && !typing) {
				event.preventDefault();
				field.current?.focus();
			}
		};
		window.addEventListener("keydown", focusOnSlash);
		return () => window.removeEventListener("keydown", focusOnSlash);
	}, []);

	if (value !== seen) {
		setSeen(value);
		if (value !== text.trim()) {
			setText(value);
		}
	}

	return (
		<div className="relative col-span-2 min-w-0 flex-1 md:max-w-xs md:min-w-48">
			<Search
				aria-hidden
				className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-2"
			/>
			<input
				ref={field}
				type="search"
				aria-keyshortcuts="/"
				aria-label="Search transactions"
				placeholder="Search"
				maxLength={100}
				value={text}
				onChange={(event) => {
					const next = event.target.value;
					setText(next);
					clearTimeout(timer.current);
					timer.current = setTimeout(() => latestOnChange.current(next.trim()), SEARCH_DELAY_MS);
				}}
				className="peer h-9 w-full rounded-md border border-line-strong bg-surface pr-3 pl-9 placeholder:text-ink-2"
			/>
			{text === "" && (
				<kbd
					aria-hidden
					className="pointer-events-none absolute top-1/2 right-2 hidden -translate-y-1/2 rounded border border-line px-1.5 font-sans text-xs text-ink-2 peer-focus:hidden lg:pointer-fine:block"
				>
					/
				</kbd>
			)}
		</div>
	);
}

export function Component() {
	const { today } = useMeta();
	const [params, setParams] = useSearchParams();
	const { data: accounts = [], isPending: accountsPending } = useQuery(accountsQuery);
	const [timesCleared, setTimesCleared] = useState(0);

	const read = (name: FilterName) => params.get(name) ?? "";
	const requestedMonth = read("month");
	const month = isoMonth.safeParse(requestedMonth).success ? requestedMonth : "";
	const account = read("account");
	const category = read("category");
	const search = read("search");
	const filtered = Boolean(month || account || category || search);

	const setFilter = (name: FilterName, value: string) =>
		setParams(
			(current) => {
				const next = new URLSearchParams(current);
				if (value) {
					next.set(name, value);
				} else {
					next.delete(name);
				}
				return next;
			},
			{ replace: true, preventScrollReset: true },
		);

	const thisMonth = today.slice(0, 7);
	const months = Array.from({ length: MONTHS_OFFERED }, (_, index) => addMonths(thisMonth, -index));
	if (month && !months.includes(month)) {
		months.push(month);
	}

	return (
		<div className="flex flex-col gap-4">
			<PageHeader title="Transactions" />
			<div role="search" className="grid grid-cols-2 gap-2 md:flex md:flex-wrap md:items-center">
				<Select
					aria-label="Month"
					value={month}
					onChange={(event) => setFilter("month", event.target.value)}
				>
					<option value="">All dates</option>
					{months.map((option) => (
						<option key={option} value={option}>
							{formatDate(option, "monthLong")}
						</option>
					))}
				</Select>
				<CategorySelect
					aria-label="Category"
					allLabel="All categories"
					value={category}
					onChange={(value) => setFilter("category", value)}
				/>
				<Select
					aria-label="Account"
					className="col-span-2 md:max-w-64"
					value={account}
					onChange={(event) => setFilter("account", event.target.value)}
				>
					<option value="">All accounts</option>
					{account && !accounts.some((option) => option.id === account) && (
						<option value={account}>{accountsPending ? "\u2026" : "Unknown account"}</option>
					)}
					{accounts.map((option) => (
						<option key={option.id} value={option.id}>
							{accountLabel(option)}
						</option>
					))}
				</Select>
				<SearchField
					// Starting over drops a search that hasn't reached the URL yet.
					key={timesCleared}
					value={search}
					onChange={(value) => setFilter("search", value)}
				/>
				{filtered && (
					<Button
						variant="ghost"
						className="col-span-2 justify-self-start"
						onClick={() => {
							setTimesCleared(timesCleared + 1);
							setParams({}, { replace: true, preventScrollReset: true });
						}}
					>
						<X aria-hidden className="size-4" />
						Clear filters
					</Button>
				)}
			</div>
			<section
				aria-labelledby="results-heading"
				// Not overflow-hidden, which would stop the day headings from sticking.
				className="overflow-clip rounded-lg border border-line bg-surface [&_section:first-child>h3]:border-t-0"
			>
				<h2 id="results-heading" className="sr-only">
					Results
				</h2>
				<TransactionList
					filters={{
						month: month || undefined,
						accountId: account || undefined,
						categoryId: category || undefined,
						search: search || undefined,
					}}
					empty={
						filtered
							? "No transactions match these filters."
							: "No transactions yet. They appear after an account's first sync."
					}
				/>
			</section>
		</div>
	);
}
