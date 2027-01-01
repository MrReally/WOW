/** Versioned, authenticated envelope. Only the public recipient key enters the app. */
const MAGIC = new TextEncoder().encode("SEVERBK1");
export async function importBackupRecipient(pem: string, cryptoProvider: Crypto = globalThis.crypto): Promise<CryptoKey> {
  const match = pem.trim().match(/^-----BEGIN PUBLIC KEY-----\s+([A-Za-z0-9+/=\s]+?)\s+-----END PUBLIC KEY-----$/);
  if (!match?.[1]) throw new Error("Нужен открытый ключ RSA в формате PUBLIC KEY (PEM)");
  const der = Uint8Array.from(atob(match[1].replace(/\s/g, "")), c => c.charCodeAt(0));
  const key = await cryptoProvider.subtle.importKey("spki", der, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
  const { modulusLength } = key.algorithm as RsaHashedKeyAlgorithm;
  if (![3072, 4096].includes(modulusLength)) throw new Error("Нужен RSA-ключ 3072 или 4096 бит");
  return key;
}
export async function encryptBackup(plain: ArrayBuffer, recipient: CryptoKey, cryptoProvider: Crypto = globalThis.crypto): Promise<ArrayBuffer> {
  const input = new Uint8Array(plain);
  // Fail closed: fixtures, error pages or truncated responses are not archives.
  if (input.byteLength < 16 || new TextDecoder().decode(input.subarray(0, 5)) !== "PGDMP") throw new Error("Сервер не вернул архив PostgreSQL");
  const secret = await cryptoProvider.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt"]);
  const raw = new Uint8Array(await cryptoProvider.subtle.exportKey("raw", secret));
  let wrapped: Uint8Array;
  try { wrapped = new Uint8Array(await cryptoProvider.subtle.encrypt({ name: "RSA-OAEP" }, recipient, raw)); }
  finally { raw.fill(0); }
  const iv = cryptoProvider.getRandomValues(new Uint8Array(12));
  const header = new Uint8Array(22 + wrapped.length);
  header.set(MAGIC);
  new DataView(header.buffer).setUint16(8, wrapped.length, false);
  header.set(iv, 10);
  header.set(wrapped, 22);
  try {
    const encrypted = new Uint8Array(await cryptoProvider.subtle.encrypt({ name: "AES-GCM", iv, additionalData: header, tagLength: 128 }, secret, plain));
    const result = new Uint8Array(header.length + encrypted.length);
    result.set(header); result.set(encrypted, header.length);
    return result.buffer;
  } finally { input.fill(0); }
}
