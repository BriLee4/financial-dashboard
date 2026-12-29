import { createContext, use } from "react";
import type { MetaDto } from "../../shared/contract.ts";

const MetaContext = createContext<MetaDto | null>(null);
export const MetaProvider = MetaContext.Provider;

/** Available on every page: the shell doesn't render one until it has loaded. */
export function useMeta(): MetaDto {
	const meta = use(MetaContext);
	if (!meta) {
		throw new Error("useMeta called outside the shell");
	}
	return meta;
}
