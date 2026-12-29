import { useSyncExternalStore } from "react";

/** Tailwind's `lg`, where pages show their columns side by side. */
const DESKTOP = window.matchMedia("(min-width: 64rem)");

function subscribe(listener: () => void) {
	DESKTOP.addEventListener("change", listener);
	return () => DESKTOP.removeEventListener("change", listener);
}

export function useIsDesktop(): boolean {
	return useSyncExternalStore(subscribe, () => DESKTOP.matches);
}
