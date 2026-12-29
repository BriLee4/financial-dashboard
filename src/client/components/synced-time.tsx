import { useEffect, useState } from "react";
import { formatTimeAgo, formatTimestamp } from "../lib/format.ts";

/** "Synced 5 minutes ago", kept current. */
export function SyncedTime({ at, className }: { at: string | null; className?: string }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const update = () => setNow(Date.now());
		const timer = setInterval(update, 60_000);
		// Browsers slow or stop timers in a background tab.
		window.addEventListener("focus", update);
		document.addEventListener("visibilitychange", update);
		return () => {
			clearInterval(timer);
			window.removeEventListener("focus", update);
			document.removeEventListener("visibilitychange", update);
		};
	}, []);

	if (!at) {
		return <span className={className}>Not synced yet</span>;
	}
	return (
		<time dateTime={at} title={formatTimestamp(at)} className={className}>
			{/* A sync can be newer than the last update of `now`. */}
			Synced {formatTimeAgo(at, Math.max(now, Date.parse(at)))}
		</time>
	);
}
