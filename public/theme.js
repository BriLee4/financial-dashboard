// Runs before first paint. src/client/lib/theme.ts takes over once the app loads.
(function () {
	let choice = null;
	try {
		choice = localStorage.getItem("theme");
	} catch {
		// Storage can be blocked; follow the system.
	}
	const dark =
		choice === "dark" || (choice !== "light" && matchMedia("(prefers-color-scheme: dark)").matches);
	document.documentElement.dataset.theme = dark ? "dark" : "light";
	const meta = document.querySelector('meta[name="theme-color"]');
	if (meta) {
		meta.setAttribute("content", dark ? "#191919" : "#ffffff");
	}
})();
