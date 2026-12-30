import { X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef } from "react";
import type { ReactNode, RefObject } from "react";
import { IconButton } from "./ui.tsx";

/**
 * For a sheet that shows how its writes went: once the user has closed it, that has to be a toast.
 * False from the moment the sheet that calls this is gone.
 */
export function useIsOpen(): RefObject<boolean> {
	const isOpen = useRef(true);
	useEffect(() => {
		isOpen.current = true;
		return () => {
			isOpen.current = false;
		};
	}, []);
	return isOpen;
}

/**
 * A modal panel: from the right on desktop, from the bottom on a phone. The native dialog element
 * provides the focus trap, Escape, and focus return.
 */
export function Sheet({
	title,
	actions,
	onClose,
	children,
}: {
	title: string;
	/** Buttons next to Close. */
	actions?: ReactNode;
	onClose: () => void;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const id = useId();
	const pressedBackdrop = useRef(false);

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
			// The dialog fills its own box, so a press on the element itself is on the backdrop.
			onPointerDown={(event) => {
				pressedBackdrop.current = event.target === event.currentTarget;
			}}
			onClick={(event) => {
				// Selecting text can end outside the sheet, which counts as a click on the dialog too.
				if (pressedBackdrop.current && event.target === event.currentTarget) {
					onClose();
				}
			}}
		>
			<div className="flex min-h-full flex-col">
				<header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-line bg-surface py-2 pr-2 pl-4">
					<h2 id={id} className="font-semibold">
						{title}
					</h2>
					<div className="flex items-center gap-1">
						{actions}
						<IconButton label="Close" onClick={onClose}>
							<X aria-hidden className="size-4" />
						</IconButton>
					</div>
				</header>
				<div className="flex flex-col gap-5 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
					{children}
				</div>
			</div>
		</dialog>
	);
}
