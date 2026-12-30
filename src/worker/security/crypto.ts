/**
 * Encrypts bank access tokens with AES-256-GCM. Stored as "v1.<base64 of IV + ciphertext>"; the
 * version allows a later change of algorithm. The connection ID is authenticated but not stored, so
 * a ciphertext copied to another row fails to decrypt.
 *
 * `keys` is TOKEN_ENCRYPTION_KEY: one key, or "new,old" while replacing one. The first encrypts and
 * any of them decrypts.
 */
const VERSION = "v1.";
const IV_BYTES = 12;
const KEY_BYTES = 32;

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
	return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

async function importKey(base64Key: string): Promise<CryptoKey> {
	let raw: Uint8Array<ArrayBuffer> | null = null;
	try {
		raw = fromBase64(base64Key);
	} catch {
		// Reported below, without repeating any part of the key.
	}
	if (raw?.length !== KEY_BYTES) {
		throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded.");
	}
	return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** Never empty: "" gives one invalid key, which throws. */
async function importKeys(keys: string | undefined): Promise<Array<CryptoKey>> {
	return Promise.all((keys ?? "").split(",").map(importKey));
}

function algorithm(iv: Uint8Array<ArrayBuffer>, connectionId: string) {
	return { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(connectionId) };
}

export async function encryptToken(
	token: string,
	connectionId: string,
	keys: string | undefined,
): Promise<string> {
	const [key] = await importKeys(keys);
	if (!key) {
		throw new Error("No encryption key.");
	}
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const ciphertext = await crypto.subtle.encrypt(
		algorithm(iv, connectionId),
		key,
		new TextEncoder().encode(token),
	);
	const packed = [...iv, ...new Uint8Array(ciphertext)];
	return VERSION + btoa(String.fromCharCode(...packed));
}

export async function decryptToken(
	stored: string,
	connectionId: string,
	keys: string | undefined,
): Promise<string> {
	const imported = await importKeys(keys);
	if (!stored.startsWith(VERSION)) {
		throw new Error("Unknown token ciphertext version.");
	}
	const packed = fromBase64(stored.slice(VERSION.length));
	const params = algorithm(packed.slice(0, IV_BYTES), connectionId);
	// Only the right key succeeds, because GCM authenticates. If none does, this rejects.
	const plaintext = await Promise.any(
		imported.map((key) => crypto.subtle.decrypt(params, key, packed.slice(IV_BYTES))),
	);
	return new TextDecoder().decode(plaintext);
}

/** While a key is being replaced: the token under the new key, or null if it already is. */
export async function renewCiphertext(
	stored: string,
	connectionId: string,
	keys: string | undefined,
): Promise<string | null> {
	const [newest, ...older] = (keys ?? "").split(",");
	if (older.length === 0) {
		return null;
	}
	try {
		await decryptToken(stored, connectionId, newest);
		return null;
	} catch {
		return encryptToken(await decryptToken(stored, connectionId, keys), connectionId, keys);
	}
}
