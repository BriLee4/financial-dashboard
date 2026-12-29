import { useSyncExternalStore } from "react";

/** Whether any request has been turned away for lack of a session. Only a reload can sign in again. */
let expired = false;
const listeners = new Set<() => void>();

export function markSessionExpired() {
	expired = true;
	for (const listener of listeners) {
		listener();
	}
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function useSessionExpired(): boolean {
	return useSyncExternalStore(subscribe, () => expired);
}
