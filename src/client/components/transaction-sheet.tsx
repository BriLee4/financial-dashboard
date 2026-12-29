import { useId, useState } from "react";
import type { FormEvent } from "react";
import type { AccountDto, TransactionDto, TransactionPatch } from "../../shared/contract.ts";
import { errorMessage } from "../api/client.ts";
import { useCreateRule, usePatchTransaction } from "../api/queries.ts";
import { accountLabel } from "../lib/accounts.ts";
import { formatDate } from "../lib/format.ts";
import { CategorySelect, useCategories } from "./category-select.tsx";
import { Amount } from "./money.tsx";
import { Sheet, useIsOpen } from "./sheet.tsx";
import { useToast } from "./toast.tsx";
import { Badge, Button } from "./ui.tsx";

const SOURCE_TEXT = {
	override: "You set this category.",
	rule: "Set by one of your rules.",
	provider: "Assigned automatically.",
};

const fieldLabel = "text-xs font-medium text-ink-2";

export function TransactionSheet({
	transaction,
	account,
	onUpdated,
	onClose,
}: {
	transaction: TransactionDto;
	account: AccountDto | undefined;
	onUpdated: (updated: TransactionDto) => void;
	onClose: () => void;
}) {
	const { nameOf } = useCategories();
	const patch = usePatchTransaction();
	const rule = useCreateRule();
	const toast = useToast();
	const isOpen = useIsOpen();
	const [note, setNote] = useState(transaction.note ?? "");
	const [status, setStatus] = useState("");
	const ids = useId();
	// Show a change while it saves, instead of snapping back to the old value.
	const pending = patch.isPending ? patch.variables.patch : {};
	const busy = patch.isPending || rule.isPending;

	const showError = (error: unknown) => {
		if (isOpen.current) {
			setStatus(errorMessage(error));
		} else {
			toast({ message: errorMessage(error) });
		}
	};
	const save = async (change: TransactionPatch, done: string) => {
		try {
			onUpdated(await patch.mutateAsync({ id: transaction.id, patch: change }));
			setStatus(done);
		} catch (error) {
			showError(error);
		}
	};
	const { merchant, categoryId } = transaction;
	const saveRule = async () => {
		try {
			await rule.mutateAsync({ matchType: "exact", pattern: merchant, categoryId });
			setStatus(`Rule saved. ${merchant} is now always ${nameOf(categoryId)}.`);
		} catch (error) {
			showError(error);
		}
	};

	const saveNote = (event: FormEvent) => {
		event.preventDefault();
		void save({ note: note.trim() || null }, "Note saved.");
	};
	const noteChanged = note.trim() !== (transaction.note ?? "");

	return (
		<Sheet title="Transaction" onClose={onClose}>
			<div>
				<p className="text-lg font-semibold wrap-anywhere">{merchant}</p>
				<Amount
					cents={transaction.amountCents}
					currency={transaction.currency}
					className="text-2xl"
				/>
				{transaction.pending && (
					<p className="mt-1">
						<Badge>Pending</Badge>
					</p>
				)}
			</div>

			<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
				<dt className="text-ink-2">Date</dt>
				<dd>{formatDate(transaction.date, "full")}</dd>
				<dt className="text-ink-2">Account</dt>
				<dd>{account ? `${accountLabel(account)}, ${account.institutionName}` : "\u2026"}</dd>
				<dt className="text-ink-2">Statement text</dt>
				<dd className="wrap-anywhere">{transaction.description}</dd>
			</dl>

			<p
				role="status"
				className={
					status ? "rounded-md border border-line-strong bg-hover px-3 py-2 font-medium" : "sr-only"
				}
			>
				{status}
			</p>

			<div className="flex flex-col gap-1.5">
				<label className={fieldLabel} htmlFor={`${ids}-category`}>
					Category
				</label>
				<CategorySelect
					id={`${ids}-category`}
					value={pending.categoryId ?? categoryId}
					disabled={busy}
					onChange={(next) => void save({ categoryId: next }, `Moved to ${nameOf(next)}.`)}
				/>
				<p className="flex min-h-9 flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
					{SOURCE_TEXT[transaction.categorySource]}
					{transaction.categorySource === "override" && (
						<Button
							variant="ghost"
							disabled={busy}
							onClick={() => void save({ categoryId: null }, "Category reset.")}
						>
							Reset
						</Button>
					)}
				</p>
				<Button
					className="h-auto min-h-9 py-1.5 whitespace-normal"
					// Saving the same rule again would change nothing.
					disabled={busy || rule.data?.categoryId === categoryId}
					onClick={() => void saveRule()}
				>
					Always categorize {merchant} as {nameOf(categoryId)}
				</Button>
			</div>

			<form className="flex flex-col gap-1.5" onSubmit={saveNote}>
				<label className={fieldLabel} htmlFor={`${ids}-note`}>
					Note
				</label>
				<textarea
					id={`${ids}-note`}
					rows={3}
					maxLength={500}
					value={note}
					onChange={(event) => setNote(event.target.value)}
					className="rounded-md border border-line-strong bg-surface px-3 py-2"
				/>
				<Button type="submit" className="self-start" disabled={busy || !noteChanged}>
					Save note
				</Button>
			</form>

			<label className="flex items-start gap-3">
				<input
					type="checkbox"
					className="mt-0.5 size-4 accent-accent"
					checked={pending.excluded ?? transaction.excluded}
					disabled={busy}
					onChange={(event) =>
						void save(
							{ excluded: event.target.checked },
							event.target.checked ? "Excluded from totals." : "Counted in totals again.",
						)
					}
				/>
				<span>
					<span className="font-medium">Exclude from totals</span>
					<span className="block text-xs text-ink-2">
						Stays in the list, but doesn’t count as spending or income.
					</span>
				</span>
			</label>
		</Sheet>
	);
}
