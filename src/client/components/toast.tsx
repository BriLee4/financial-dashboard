import { X } from "lucide-react";
import { createContext, use, useCallback, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { IconButton } from "./ui.tsx";

interface ToastInput {
	message: string;
	undo?: () => void;
	action?: { label: string; run: () => void };
}
type ShowToast = (toast: ToastInput) => void;

const ToastContext = createContext<ShowToast>(() => {});
const VISIBLE_MS = 8000;

/** One message at a time; a new one replaces the last. */
export function ToastProvider({ children }: { children: ReactNode }) {
	const [toast, setToast] = useState<ToastInput | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	const hold = useCallback(() => clearTimeout(timer.current), []);
	const release = useCallback(() => {
		clearTimeout(timer.current);
		timer.current = setTimeout(() => setToast(null), VISIBLE_MS);
	}, []);
	const show = useCallback<ShowToast>(
		(next) => {
			setToast(next);
			release();
		},
		[release],
	);
	const dismiss = useMemo(
		() => () => {
			hold();
			setToast(null);
		},
		[hold],
	);

	const actions = [toast?.undo && { label: "Undo", run: toast.undo }, toast?.action].filter(
		(action) => action !== undefined,
	);

	return (
		<ToastContext value={show}>
			{children}
			<div
				role="status"
				className="pointer-events-none fixed inset-x-0 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-40 flex justify-center px-4 lg:bottom-6"
			>
				{toast && (
					<div
						onPointerEnter={hold}
						onPointerLeave={release}
						onFocus={hold}
						onBlur={release}
						className="pointer-events-auto flex animate-rise max-w-xl items-center gap-2 rounded-lg border border-line-strong bg-surface py-1 pr-1 pl-4 shadow-lg"
					>
						<span className="py-1.5">{toast.message}</span>
						{actions.map(({ label, run }) => (
							<button
								key={label}
								type="button"
								className="rounded px-2 py-1.5 text-left font-medium text-accent-ink hover:bg-hover"
								onClick={() => {
									dismiss();
									run();
								}}
							>
								{label}
							</button>
						))}
						<IconButton label="Dismiss" onClick={dismiss}>
							<X aria-hidden className="size-4" />
						</IconButton>
					</div>
				)}
			</div>
		</ToastContext>
	);
}

export function useToast(): ShowToast {
	return use(ToastContext);
}
