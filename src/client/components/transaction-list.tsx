import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { StickyNote } from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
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
import { formatDay, formatDayHeading } from "../lib/format.ts";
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
	const { merchant, categoryId } = transaction;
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
	const changeCategory = async (newCategoryId: string) => {
		try {
			await patch.mutateAsync({ id: transaction.id, patch: { categoryId: newCategoryId } });
			toast({
				message: `Moved to ${nameOf(newCategoryId)}.`,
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
		<li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 transition-colors hover:bg-hover @xl:grid-cols-[minmax(0,1fr)_10.5rem_7rem]">
			<div className="min-w-0">
				<div className="flex min-w-0 items-center gap-2">
					<button
						type="button"
						onClick={onOpen}
						className={cx(
							"min-w-0 truncate text-left font-medium after:absolute after:inset-0",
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
					disabled={patch.isPending}
					onChange={(newCategoryId) => void changeCategory(newCategoryId)}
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

/** Owns the details sheet, so a row's data stays current while its sheet is open. */
export function TransactionRows({
	items,
	today,
	children,
}: {
	items: Array<TransactionDto>;
	today?: string;
	children: (renderRow: (transaction: TransactionDto) => ReactNode) => ReactNode;
}) {
	const accounts = useQuery(accountsQuery).data;
	const [open, setOpen] = useState<TransactionDto | null>(null);
	const accountOf = (transaction: TransactionDto) =>
		accounts?.find((account) => account.id === transaction.accountId);
	// An edit can move the open transaction out of the filtered list; keep showing it, as edited.
	const current = open && (items.find((item) => item.id === open.id) ?? open);

	return (
		<>
			{/* Rows adapt to the list's width, which isn't tied to the window's. */}
			<div className="@container">
				{children((transaction) => (
					<TransactionRow
						key={transaction.id}
						transaction={transaction}
						account={accountOf(transaction)}
						today={today}
						onOpen={() => setOpen(transaction)}
					/>
				))}
			</div>
			{current && (
				<TransactionSheet
					key={current.id}
					transaction={current}
					account={accountOf(current)}
					onUpdated={(updated) => setOpen((shown) => (shown?.id === updated.id ? updated : shown))}
					onClose={() => setOpen(null)}
				/>
			)}
		</>
	);
}

const flatten = (data: InfiniteData<TransactionsPageDto>) =>
	data.pages.flatMap((page) => page.items);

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
					{query.isPlaceholderData && (
						<p role="status" className="absolute top-1 right-4 text-xs font-medium">
							{"Searching\u2026"}
						</p>
					)}
					<TransactionRows items={flatten(data)}>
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
