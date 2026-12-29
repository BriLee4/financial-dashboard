import { useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import type { FormEvent } from "react";
import type { RuleInput } from "../../shared/contract.ts";
import { errorMessage } from "../api/client.ts";
import { rulesQuery, useCreateRule, useDeleteRule } from "../api/queries.ts";
import { CategorySelect, useCategories } from "../components/category-select.tsx";
import { useMeta } from "../components/meta.tsx";
import { REPO_URL, ThemeToggle } from "../components/shell.tsx";
import { useToast } from "../components/toast.tsx";
import {
	Button,
	IconButton,
	PageHeader,
	Panel,
	QueryView,
	Select,
	SkeletonRows,
} from "../components/ui.tsx";

const MATCH_LABELS = { exact: "is exactly", contains: "contains" };
const NEW_RULE: RuleInput = { matchType: "contains", pattern: "", categoryId: "" };

function RuleForm() {
	const create = useCreateRule();
	const toast = useToast();
	const { nameOf } = useCategories();
	const [rule, setRule] = useState(NEW_RULE);

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		try {
			const { pattern, categoryId } = await create.mutateAsync(rule);
			setRule(NEW_RULE);
			toast({ message: `Rule added: ${pattern} is now ${nameOf(categoryId)}.` });
		} catch (error) {
			toast({ message: errorMessage(error) });
		}
	};

	return (
		<form
			aria-label="Add a rule"
			onSubmit={(event) => void submit(event)}
			className="flex flex-wrap items-center gap-2 border-b border-line px-4 pt-1 pb-3"
		>
			<span className="text-ink-2">Merchant</span>
			<Select
				aria-label="Match type"
				className="max-sm:flex-1"
				value={rule.matchType}
				onChange={(event) =>
					setRule({ ...rule, matchType: event.target.value === "exact" ? "exact" : "contains" })
				}
			>
				<option value="contains">{MATCH_LABELS.contains}</option>
				<option value="exact">{MATCH_LABELS.exact}</option>
			</Select>
			<input
				aria-label="Merchant text"
				required
				maxLength={100}
				// The contract wants two characters, not counting spaces around them.
				pattern=".*\S.*\S.*"
				title="At least 2 characters"
				placeholder="Name or part of it"
				autoComplete="off"
				value={rule.pattern}
				onChange={(event) => setRule({ ...rule, pattern: event.target.value })}
				className="h-9 min-w-0 rounded-md border border-line-strong bg-surface px-3 placeholder:text-ink-2 max-sm:w-full sm:flex-1"
			/>
			<CategorySelect
				aria-label="Category"
				required
				allLabel="Choose a category"
				className="max-sm:flex-1"
				value={rule.categoryId}
				onChange={(categoryId) => setRule({ ...rule, categoryId })}
			/>
			<Button type="submit" disabled={create.isPending}>
				Add rule
			</Button>
		</form>
	);
}

function RulesPanel() {
	const query = useQuery(rulesQuery);
	const remove = useDeleteRule();
	const toast = useToast();
	const { nameOf } = useCategories();

	const deleteRule = async (id: string) => {
		try {
			await remove.mutateAsync(id);
			toast({ message: "Rule deleted." });
		} catch (error) {
			toast({ message: errorMessage(error) });
		}
	};

	return (
		<Panel
			flush
			title="Category rules"
			description="Applied to past and future transactions, except ones you've categorized yourself."
		>
			<RuleForm />
			<QueryView
				query={query}
				skeleton={<SkeletonRows rows={3} className="px-4" />}
				empty={(rules) =>
					rules.length === 0 &&
					"No rules yet. You can also add one from a transaction, with “Always categorize”."
				}
			>
				{(rules) => (
					<ul className="divide-y divide-line">
						{rules.map((rule) => (
							<li
								key={rule.id}
								className="flex items-center justify-between gap-3 py-1.5 pr-2 pl-4"
							>
								<p className="min-w-0 wrap-anywhere">
									<span className="text-ink-2">Merchant {MATCH_LABELS[rule.matchType]}</span>{" "}
									<span className="font-medium">{rule.pattern}</span>{" "}
									<span className="text-ink-2">→</span>{" "}
									<span className="font-medium">{nameOf(rule.categoryId)}</span>
								</p>
								<IconButton
									label={`Delete the rule for ${rule.pattern}`}
									disabled={remove.isPending}
									onClick={() => void deleteRule(rule.id)}
								>
									<Trash2 aria-hidden className="size-4" />
								</IconButton>
							</li>
						))}
					</ul>
				)}
			</QueryView>
		</Panel>
	);
}

export function Component() {
	const meta = useMeta();
	return (
		<div className="flex max-w-3xl flex-col gap-4">
			<PageHeader title="Settings" />
			<RulesPanel />
			<Panel title="Appearance">
				<div className="flex items-center justify-between gap-3">
					<span>Theme</span>
					<ThemeToggle />
				</div>
			</Panel>
			<Panel title="About">
				<dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2">
					<dt className="text-ink-2">Data</dt>
					<dd>
						{meta.mode === "demo"
							? "Made-up accounts and transactions. Read-only."
							: "Your own accounts, synced through Plaid."}
					</dd>
					{meta.userEmail && (
						<>
							<dt className="text-ink-2">Signed in as</dt>
							<dd className="wrap-anywhere">{meta.userEmail}</dd>
						</>
					)}
					<dt className="text-ink-2">Source</dt>
					<dd>
						<a
							href={REPO_URL}
							target="_blank"
							rel="noreferrer"
							className="font-medium wrap-anywhere text-accent-ink hover:underline"
						>
							BriLee4/financial-dashboard on GitHub
						</a>
					</dd>
				</dl>
			</Panel>
		</div>
	);
}
