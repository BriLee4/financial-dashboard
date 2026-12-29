import { Link } from "react-router";
import { buttonClass } from "../components/ui.tsx";

export function Component() {
	return (
		<div className="flex flex-col items-center gap-4 py-24">
			<title>Page not found · Financial Dashboard</title>
			<h1 className="text-lg font-semibold">Page not found</h1>
			<Link to="/" className={buttonClass()}>
				Go to the overview
			</Link>
		</div>
	);
}
