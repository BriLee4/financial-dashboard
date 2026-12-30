import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { StickyNote } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { flushSync } from "react-dom";
import type { AccountDto, TransactionDto, TransactionsPageDto } from "../../shared/contract.ts";
import { errorMessage } from "../api/client.ts";
import {
	accountsQuery,
	transactionsQuery,
	useCreateRule,
	usePatchTransaction,
} from "../api/queries.ts";
import type { TransactionFilters } from "../api/queries.ts";
import { accountLabel } from "../lib/accounts.ts";
import { cx } from "../lib/cx.ts";
import { formatDay, formatDayHeading, formatMoney } from "../lib/format.ts";
import { CategorySelect, useCategories } from "./category-select.tsx";
import { useMeta } from "./meta.tsx";
import { Amount } from "./money.tsx";
import { useToast } from "./toast.tsx";
import { TransactionSheet } from "./transaction-sheet.tsx";
import { Badge, Button, EmptyState, QueryView, SkeletonRows } from "./ui.tsx";

/** Consecutive transactions with the same date; the API returns newest first. */
function groupByDay(items: Array<TransactionDto>) {
	const days: Array<{ date: string; items: Array<TransactionDto> }> = [];
	for (const item of items) {
		const last = days.at(-1);
		if (last?.date === item.date) {
			last.items.push(item);
		} else {
			days.push({ date: item.date, items: [item] });
		}
	}
	return days;
}

export function TransactionRow({
	transaction,
	account,
	today,
	onOpen,
}: {
	transaction: TransactionDto;
	account: AccountDto | undefined;
	/** Shows the date in the row, for lists without day headings. */
	today?: string;
	onOpen: () => void;
}) {
	const { nameOf, kindOf } = useCategories();
	const patch = usePatchTransaction();
	const rule = useCreateRule();
	const toast = useToast();
	const { id, merchant, categoryId } = transaction;
	const uncounted = transaction.excluded || kindOf(categoryId) === "transfer";

	// Awaited, because mutate's own callbacks are dropped if the change moves this row out of the list.
	const createRule = async (newCategoryId: string) => {
		try {
			await rule.mutateAsync({ matchType: "exact", pattern: merchant, categoryId: newCategoryId });
			toast({ message: `${merchant} will always be ${nameOf(newCategoryId)}.` });
		} catch (error) {
			toast({ message: errorMessage(error) });
		}
	};
	const undo = async () => {
		const before = transaction.categorySource === "override" ? categoryId : null;
		try {
			await patch.mutateAsync({ id, patch: { categoryId: before } });
			toast({ message: `Moved back to ${nameOf(categoryId)}.` });
		} catch (error) {
			toast({ message: errorMessage(error) });
		}
	};
	const changeCategory = async (newCategoryId: string) => {
		try {
			await patch.mutateAsync({ id, patch: { categoryId: newCategoryId } });
			toast({
				message: `Moved to ${nameOf(newCategoryId)}.`,
				undo: () => void undo(),
				action: {
					label: `Always do this for ${merchant}`,
					run: () => void createRule(newCategoryId),
				},
			});
		} catch (error) {
			toast({ message: errorMessage(error) });
		}
	};

	return (
		<li
			data-row={id}
			className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 transition-colors hover:bg-hover @xl:grid-cols-[minmax(0,1fr)_10.5rem_7rem]"
		>
			<div className="min-w-0">
				<div className="flex min-w-0 items-center gap-2">
					<button
						type="button"
						onClick={onOpen}
						className={cx(
							// Focus scrolls the row clear of the headings and the phone's navigation.
							"min-w-0 scroll-mt-24 scroll-mb-24 truncate text-left font-medium after:absolute after:inset-0",
							transaction.excluded && "text-ink-2 line-through",
						)}
					>
						{merchant}
						<span className="sr-only">, open details</span>
					</button>
					{transaction.pending && <Badge>Pending</Badge>}
					{transaction.excluded && <Badge>Excluded</Badge>}
				</div>
				<p className="truncate text-xs text-ink-2">
					{today && `${formatDay(transaction.date, today)} · `}
					<span className="@xl:hidden">{nameOf(categoryId)} · </span>
					{account ? accountLabel(account) : "\u00a0"}
					{transaction.note && (
						<>
							{" · "}
							<StickyNote aria-label="Note:" className="inline size-3 align-[-1px]" />{" "}
							{transaction.note}
						</>
					)}
				</p>
			</div>
			{/* A narrow list has no room for this: the row opens the sheet, which has it too. */}
			<div className="relative z-[1] hidden @xl:block">
				<CategorySelect
					compact
					aria-label={`Category for ${merchant}`}
					className="w-full"
					value={(patch.isPending && patch.variables.patch.categoryId) || categoryId}
					// Not disabled while saving, which would take the keyboard's place in the list away.
					aria-busy={patch.isPending}
					onChange={(newCategoryId) => {
						if (!patch.isPending) {
							void changeCategory(newCategoryId);
						}
					}}
				/>
			</div>
			<Amount
				cents={transaction.amountCents}
				currency={transaction.currency}
				muted={uncounted}
				className="text-right"
			/>
		</li>
	);
}

type RowControl = "button" | "select";

/** Up and down move between rows. In the category field they change the category, as usual. */
function moveBetweenRows(event: KeyboardEvent<HTMLElement>) {
	const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
	const buttons = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-row] button")];
	const index = buttons.findIndex((button) => button.matches(":focus"));
	const next = step && index !== -1 && buttons[index + step];
	if (next && !event.altKey && !event.metaKey) {
		event.preventDefault();
		next.focus();
	}
}

/** Owns the details sheet, so a row's data stays current while its sheet is open. */
export function TransactionRows({
	items,
	today,
	onNearEnd,
	children,
}: {
	items: Array<TransactionDto>;
	today?: string;
	/** Called when the sheet gets to the last few transactions, so that more can be loaded. */
	onNearEnd?: () => void;
	children: (renderRow: (transaction: TransactionDto) => ReactNode) => ReactNode;
}) {
	const accounts = useQuery(accountsQuery).data;
	const [open, setOpen] = useState<{ transaction: TransactionDto; index: number } | null>(null);
	const list = useRef<HTMLDivElement>(null);
	const focused = useRef<{ id: string; index: number; control: RowControl } | null>(null);
	const accountOf = (transaction: TransactionDto) =>
		accounts?.find((account) => account.id === transaction.accountId);
	// An edit can move the open transaction out of the filtered list; keep showing it, as edited.
	const found = open ? items.findIndex((item) => item.id === open.transaction.id) : -1;
	const current = open && (items[found] ?? open.transaction);

	const focusRow = (id: string, index: number, control: RowControl = "button") => {
		// The transaction that took its place, or the last one.
		const row = items.find((item) => item.id === id) ?? items[index] ?? items.at(-1);
		if (row) {
			const element = list.current?.querySelector(`[data-row="${CSS.escape(row.id)}"]`);
			element?.querySelector<HTMLElement>(control)?.focus();
		}
	};
	// A new category can remove the row being edited from a filtered list. Carry on from there.
	useLayoutEffect(() => {
		const last = focused.current;
		if (last && document.activeElement === document.body) {
			focusRow(last.id, last.index, last.control);
		}
	});

	const show = (transaction: TransactionDto | undefined) => {
		if (transaction) {
			const index = items.indexOf(transaction);
			setOpen({ transaction, index });
			if (index >= items.length - 3) {
				onNearEnd?.();
			}
		}
	};
	const close = () => {
		// Closing returns focus to where the sheet was opened, which may be many transactions ago.
		flushSync(() => setOpen(null));
		if (open) {
			focusRow(open.transaction.id, open.index);
		}
	};
	const previous = open ? items[(found < 0 ? open.index : found) - 1] : undefined;
	const next = open ? items[found < 0 ? open.index : found + 1] : undefined;

	return (
		<>
			{/* Rows adapt to the list's width, which isn't tied to the window's. */}
			<div
				ref={list}
				className="@container"
				onKeyDown={moveBetweenRows}
				onFocus={({ target }) => {
					const id = target.closest<HTMLElement>("[data-row]")?.dataset.row;
					const index = items.findIndex((item) => item.id === id);
					focused.current = id
						? { id, index, control: target.matches("select") ? "select" : "button" }
						: null;
				}}
				onBlur={() => {
					focused.current = null;
				}}
			>
				{children((transaction) => (
					<TransactionRow
						key={transaction.id}
						transaction={transaction}
						account={accountOf(transaction)}
						today={today}
						onOpen={() => show(transaction)}
					/>
				))}
			</div>
			{current && (
				<TransactionSheet
					transaction={current}
					account={accountOf(current)}
					onUpdated={(updated) =>
						setOpen((shown) =>
							shown?.transaction.id === updated.id ? { ...shown, transaction: updated } : shown,
						)
					}
					onPrevious={previous && (() => show(previous))}
					onNext={next && (() => show(next))}
					onClose={close}
				/>
			)}
		</>
	);
}

const flatten = (data: InfiniteData<TransactionsPageDto>) =>
	data.pages.flatMap((page) => page.items);

/** What a filter adds up to. Transfers and excluded transactions only add to the count. */
function TotalsLine({
	totals,
	searching,
}: {
	totals: TransactionsPageDto["totals"];
	searching: boolean;
}) {
	if (!searching && !totals?.count) {
		return null;
	}
	const { count = 0, incomeCents = 0, spendingCents = 0 } = totals ?? {};
	return (
		<p
			role="status"
			// The first heading drops its border when it starts the panel, but here it follows this line.
			className="flex animate-appear flex-wrap justify-between gap-x-4 px-4 py-2 text-ink-2 [&+div_h3]:border-t!"
		>
			{searching ? (
				"Searching\u2026"
			) : (
				<>
					<span>
						{count.toLocaleString("en-US")} transaction{count === 1 ? "" : "s"}
					</span>
					<span className="flex flex-wrap gap-x-4">
						{incomeCents !== 0 && (
							<span>
								Income{" "}
								<span className="font-medium text-ink tabular-nums">
									{formatMoney(incomeCents)}
								</span>
							</span>
						)}
						{spendingCents !== 0 && (
							<span>
								Spending{" "}
								<span className="font-medium text-ink tabular-nums">
									{formatMoney(spendingCents)}
								</span>
							</span>
						)}
					</span>
				</>
			)}
		</p>
	);
}

export function TransactionList({
	filters,
	empty,
}: {
	filters: TransactionFilters;
	empty: ReactNode;
}) {
	const { today } = useMeta();
	const query = useInfiniteQuery(transactionsQuery(filters));

	return (
		<QueryView
			query={query}
			previous="dimmed"
			skeleton={<SkeletonRows rows={12} className="px-4" />}
		>
			{(data) => (
				<>
					<TotalsLine totals={data.pages[0]?.totals} searching={query.isPlaceholderData} />
					<TransactionRows
						items={flatten(data)}
						onNearEnd={() => {
							if (query.hasNextPage && !query.isFetchingNextPage) {
								void query.fetchNextPage();
							}
						}}
					>
						{(renderRow) =>
							// Not QueryView's empty state, because this has to stay mounted: moving a list's only
							// transaction to another category empties it while the sheet is still open.
							flatten(data).length === 0 ? (
								<EmptyState>{empty}</EmptyState>
							) : (
								groupByDay(flatten(data)).map((day) => (
									<section key={day.date}>
										{/* Stays in view while its transactions scroll past, below the phone header. */}
										<h3 className="sticky top-12 z-[2] border-y border-line bg-page lg:top-0 px-4 py-1 text-xs font-medium text-ink-2">
											{formatDayHeading(day.date, today)}
										</h3>
										<ul className="divide-y divide-line">{day.items.map(renderRow)}</ul>
									</section>
								))
							)
						}
					</TransactionRows>
					{query.isFetchNextPageError && (
						<p role="alert" className="px-4 pt-3 text-center">
							{errorMessage(query.error)}
						</p>
					)}
					{query.hasNextPage && (
						<div className="flex justify-center border-t border-line p-3">
							<Button
								disabled={query.isFetchingNextPage}
								onClick={() => void query.fetchNextPage()}
							>
								{query.isFetchingNextPage ? "Loading\u2026" : "Load more"}
							</Button>
						</div>
					)}
				</>
			)}
		</QueryView>
	);
}
