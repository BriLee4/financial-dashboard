import { useSyncExternalStore } from "react";

export type ThemeChoice = "system" | "light" | "dark";

/** Shared with public/theme.js, which applies the theme before first paint. */
const STORAGE_KEY = "theme";
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();
let choice: ThemeChoice = readChoice();

function readChoice(): ThemeChoice {
	try {
		const stored = localStorage.getItem(STORAGE_KEY);
		return stored === "light" || stored === "dark" ? stored : "system";
	} catch {
		return "system";
	}
}

function apply() {
	const dark = choice === "dark" || (choice === "system" && systemDark.matches);
	document.documentElement.dataset.theme = dark ? "dark" : "light";
	document
		.querySelector('meta[name="theme-color"]')
		?.setAttribute("content", dark ? "#191919" : "#ffffff");
	for (const listener of listeners) {
		listener();
	}
}

systemDark.addEventListener("change", apply);
window.addEventListener("storage", (event) => {
	if (event.key === STORAGE_KEY) {
		choice = readChoice();
		apply();
	}
});

export function setTheme(next: ThemeChoice) {
	choice = next;
	try {
		localStorage.setItem(STORAGE_KEY, next);
	} catch {
		// The choice still applies until the page is closed.
	}
	apply();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useThemeChoice(): ThemeChoice {
	return useSyncExternalStore(subscribe, () => choice);
}
