import { X } from "lucide-react";
import { useLayoutEffect, useId, useRef } from "react";
import type { ReactNode } from "react";
import { IconButton } from "./ui.tsx";

/**
 * A modal panel: from the right on desktop, from the bottom on a phone. The native dialog element
 * provides the focus trap, Escape, and focus return.
 */
export function Sheet({
	title,
	onClose,
	children,
}: {
	title: string;
	onClose: () => void;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const id = useId();

	// A layout effect, because its cleanup runs before React removes the dialog. Closing it any later
	// would lose the focus return.
	useLayoutEffect(() => {
		const dialog = ref.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);

	return (
		<dialog
			ref={ref}
			aria-labelledby={id}
			className="sheet overflow-y-auto border-line bg-surface text-ink shadow-xl sm:border-l"
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			onClick={(event) => {
				// The dialog fills its own box, so a click on the element itself is the backdrop.
				if (event.target === event.currentTarget) {
					onClose();
				}
			}}
		>
			<div className="flex min-h-full flex-col">
				<header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-surface py-2 pr-2 pl-4">
					<h2 id={id} className="font-semibold">
						{title}
					</h2>
					<IconButton label="Close" onClick={onClose}>
						<X aria-hidden className="size-4" />
					</IconButton>
				</header>
				<div className="flex flex-col gap-5 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
					{children}
				</div>
			</div>
		</dialog>
	);
}
