import { Button } from "./ui.tsx";

/**
 * The router renders this in place of a page that threw, including one whose code failed to load
 * because a new version was deployed. Reloading fixes that case and is a fair retry for the rest.
 */
export function PageError() {
	return (
		<div
			role="alert"
			className="mx-auto flex max-w-sm flex-col items-center gap-4 py-24 text-center"
		>
			<h1 className="text-lg font-semibold">This page stopped working</h1>
			<p className="text-ink-2">
				Your data isn’t affected. Reload to try again; the app may also have been updated since you
				opened it.
			</p>
			<Button variant="primary" onClick={() => window.location.reload()}>
				Reload
			</Button>
		</div>
	);
}
