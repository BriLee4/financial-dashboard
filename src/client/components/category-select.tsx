import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import type { CategoryKind } from "../../shared/contract.ts";
import { categoriesQuery } from "../api/queries.ts";
import { Select } from "./ui.tsx";

const GROUPS: ReadonlyArray<{ kind: CategoryKind; label: string }> = [
	{ kind: "expense", label: "Spending" },
	{ kind: "income", label: "Income" },
	{ kind: "transfer", label: "Not counted" },
];

export function useCategories() {
	const { data } = useQuery(categoriesQuery);
	const find = (id: string) => data?.find((category) => category.id === id);
	return {
		categories: data ?? [],
		nameOf: (id: string) => find(id)?.name ?? "\u2026",
		kindOf: (id: string) => find(id)?.kind,
	};
}

export function CategorySelect({
	value,
	onChange,
	allLabel,
	...props
}: Omit<ComponentProps<typeof Select>, "value" | "onChange" | "children"> & {
	value: string;
	onChange: (categoryId: string) => void;
	/** Adds a first option with an empty value. */
	allLabel?: string;
}) {
	const { categories } = useCategories();
	return (
		<Select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
			{allLabel && <option value="">{allLabel}</option>}
			{value !== "" && !categories.some((category) => category.id === value) && (
				<option value={value}>{categories.length === 0 ? "\u2026" : "Unknown category"}</option>
			)}
			{GROUPS.map(({ kind, label }) => (
				<optgroup key={kind} label={label}>
					{categories
						.filter((category) => category.kind === kind)
						.map((category) => (
							<option key={category.id} value={category.id}>
								{category.name}
							</option>
						))}
				</optgroup>
			))}
		</Select>
	);
}
