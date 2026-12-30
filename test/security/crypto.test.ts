import { describe, expect, it } from "vite-plus/test";
import { decryptToken, encryptToken, renewCiphertext } from "../../src/worker/security/crypto.ts";
import { ENCRYPTION_KEY as KEY } from "../helpers/private-app.ts";

const TOKEN = "access-sandbox-1234";

describe("token encryption", () => {
	it("round-trips, with a different ciphertext every time", async () => {
		const first = await encryptToken(TOKEN, "a", KEY);
		const second = await encryptToken(TOKEN, "a", KEY);
		expect(first).toMatch(/^v1\./);
		expect(first).not.toBe(second);
		expect(first).not.toContain(TOKEN);
		expect(await decryptToken(first, "a", KEY)).toBe(TOKEN);
	});

	it("rejects a ciphertext moved to another connection", async () => {
		const stored = await encryptToken(TOKEN, "a", KEY);
		await expect(decryptToken(stored, "b", KEY)).rejects.toThrow();
	});

	it("rejects a changed ciphertext and another key", async () => {
		const stored = await encryptToken(TOKEN, "a", KEY);
		const last = stored.length - 6;
		const tampered = `${stored.slice(0, last)}${stored[last] === "A" ? "B" : "A"}${stored.slice(last + 1)}`;
		await expect(decryptToken(tampered, "a", KEY)).rejects.toThrow();
		await expect(decryptToken(stored, "a", btoa("x".repeat(32)))).rejects.toThrow();
		await expect(decryptToken(stored.slice(3), "a", KEY)).rejects.toThrow();
	});

	it("reads tokens under either key while a key is being replaced", async () => {
		const newKey = btoa("n".repeat(32));
		const both = `${newKey},${KEY}`;
		const old = await encryptToken(TOKEN, "a", KEY);
		expect(await decryptToken(old, "a", both)).toBe(TOKEN);
		expect(await decryptToken(await encryptToken(TOKEN, "a", both), "a", newKey)).toBe(TOKEN);

		const renewed = (await renewCiphertext(old, "a", both)) ?? "";
		expect(await decryptToken(renewed, "a", newKey)).toBe(TOKEN);
		expect(await renewCiphertext(renewed, "a", both)).toBeNull();
		expect(await renewCiphertext(old, "a", KEY)).toBeNull();
		await expect(renewCiphertext(old, "b", both)).rejects.toThrow();
	});

	it.each([
		undefined,
		"",
		`${KEY},`,
		`${KEY},short`,
		"not base64!",
		btoa("too short"),
		btoa("x".repeat(33)),
	])("rejects a key that isn't 32 bytes, without quoting it: %s", async (key) => {
		const error = await encryptToken(TOKEN, "a", key).catch((error_: unknown) => error_);
		expect(String(error)).toBe("Error: TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
	});
});
