/** The API's limit. A longer bank description is found by how it starts. */
const MAX_SEARCH = 100;

export function merchantPath(merchant: string): string {
	// Cutting an emoji in half would leave something that can't be put in a URL.
	const search = merchant.slice(0, MAX_SEARCH).replace(/[\uD800-\uDBFF]$/, "");
	return `/transactions?search=${encodeURIComponent(search)}`;
}
