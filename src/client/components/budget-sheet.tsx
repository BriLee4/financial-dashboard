import { useId, useState } from "react";
import type { FormEvent } from "react";
import { budgetInput } from "../../shared/contract.ts";
import type { BudgetDto } from "../../shared/contract.ts";
import { errorMessage } from "../api/client.ts";
import { useSaveBudgets } from "../api/queries.ts";
import { parseDollars } from "../lib/budgets.ts";
import { formatMoney } from "../lib/format.ts";
import { useCategories } from "./category-select.tsx";
import { Sheet, useIsOpen } from "./sheet.tsx";
import { useToast } from "./toast.tsx";
import { Button } from "./ui.tsx";

/** What a field starts with: "1250" or "1250.50". */
const toFieldText = (cents: number) =>
	formatMoney(cents, { whole: cents % 100 === 0 }).replaceAll(/[$,]/g, "");

function amountError(text: string): string {
	const valid =
		text.trim() === "" || budgetInput.safeParse({ amountCents: parseDollars(text) }).success;
	return valid ? "" : "Enter an amount from $0.01 to $1,000,000, or leave it blank for no budget.";
}

export function BudgetSheet({
	budgets,
	onClose,
}: {
	budgets: Array<BudgetDto>;
	onClose: () => void;
}) {
	const { categories } = useCategories();
	const save = useSaveBudgets();
	const toast = useToast();
	const isOpen = useIsOpen();
	const ids = useId();
	const [texts, setTexts] = useState<Readonly<Record<string, string>>>(() =>
		Object.fromEntries(budgets.map((row) => [row.categoryId, toFieldText(row.amountCents)])),
	);

	// Only reached once every field is valid: the browser points out the first that isn't.
	const submit = async (event: FormEvent) => {
		event.preventDefault();
		const current = new Map(budgets.map((row) => [row.categoryId, row.amountCents]));
		const changes = Object.entries(texts)
			.map(([categoryId, text]) => ({ categoryId, amountCents: parseDollars(text) }))
			.filter((row) => row.amountCents !== (current.get(row.categoryId) ?? null));
		if (changes.length === 0) {
			onClose();
			return;
		}
		try {
			await save.mutateAsync(changes);
			toast({ message: "Budgets saved." });
			if (isOpen.current) {
				onClose();
			}
		} catch (error) {
			// An open sheet shows it below the fields.
			if (!isOpen.current) {
				toast({ message: errorMessage(error) });
			}
		}
	};

	return (
		<Sheet title="Monthly budgets" onClose={onClose}>
			<p className="text-ink-2">
				The same amount applies to every month. Leave a category blank for no budget.
			</p>
			<form className="flex flex-col gap-2" onSubmit={(event) => void submit(event)}>
				{categories
					.filter((category) => category.kind === "expense")
					.map(({ id, name }) => (
						<div key={id} className="flex items-center justify-between gap-3">
							<label htmlFor={`${ids}-${id}`}>{name}</label>
							<span className="relative">
								<span
									aria-hidden
									className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-ink-2"
								>
									$
								</span>
								<input
									id={`${ids}-${id}`}
									inputMode="decimal"
									autoComplete="off"
									value={texts[id] ?? ""}
									onChange={(event) => {
										const { value } = event.target;
										event.target.setCustomValidity(amountError(value));
										setTexts((all) => ({ ...all, [id]: value }));
									}}
									className="h-9 w-32 rounded-md border border-line-strong bg-surface pr-3 pl-7 text-right tabular-nums"
								/>
							</span>
						</div>
					))}
				<p
					role="status"
					className={
						save.isError
							? "mt-2 rounded-md border border-line-strong bg-hover px-3 py-2 font-medium"
							: "sr-only"
					}
				>
					{save.isError && errorMessage(save.error)}
				</p>
				<Button type="submit" variant="primary" className="mt-2" disabled={save.isPending}>
					Save budgets
				</Button>
			</form>
		</Sheet>
	);
}
