
import { beforeAll, describe, expect, it } from "vitest";
import { createDecipheriv, generateKeyPairSync, privateDecrypt, constants, webcrypto, type KeyObject } from "node:crypto";
import { encryptBackup, importBackupRecipient } from "./encryptedBackup.ts";
const provider = webcrypto as unknown as Crypto;
let key: { publicKey: KeyObject; privateKey: KeyObject };
let recipient: CryptoKey;
beforeAll(async () => {
  key = generateKeyPairSync("rsa", { modulusLength: 3072 });
  recipient = await importBackupRecipient(key.publicKey.export({ type: "spki", format: "pem" }).toString(), provider);
});
function open(input: ArrayBuffer) {
  const buf = Buffer.from(input);
  expect(buf.subarray(0, 8).toString()).toBe("SEVERBK1");
  const length = buf.readUInt16BE(8);
  const end = 22 + length;
  const raw = privateDecrypt({ key: key.privateKey, oaepHash: "sha256", padding: constants.RSA_PKCS1_OAEP_PADDING }, buf.subarray(22, end));
  const cipher = createDecipheriv("aes-256-gcm", raw, buf.subarray(10, 22));
  cipher.setAAD(buf.subarray(0, end));
  cipher.setAuthTag(buf.subarray(-16));
  return Buffer.concat([cipher.update(buf.subarray(end, -16)), cipher.final()]);
}
describe("protected database export", () => {
  it("encrypts a synthetic archive, wipes source buffer and decrypts with matching private key", async () => {
    const bytes = new TextEncoder().encode("PGDMP synthetic archive only");
    const expected = Buffer.from(bytes);
    const encrypted = await encryptBackup(bytes.buffer, recipient, provider);
    expect(bytes.every(x => x === 0)).toBe(true);
    expect(Buffer.from(encrypted).includes(expected)).toBe(false);
    expect(open(encrypted)).toEqual(expected);
  });
  it("uses fresh keys and IVs and rejects modified ciphertext or header", async () => {
    const data = () => new TextEncoder().encode("PGDMP synthetic archive only").buffer;
    const one = await encryptBackup(data(), recipient, provider);
    const two = await encryptBackup(data(), recipient, provider);
    expect(Buffer.from(one).equals(Buffer.from(two))).toBe(false);
    for (const offset of [12, one.byteLength - 20, one.byteLength - 1]) {
      const tampered = new Uint8Array(one.slice(0)); tampered[offset] = tampered[offset]! ^ 1;
      expect(() => open(tampered.buffer)).toThrow();
    }
  });
  it("rejects malformed / private keys and nonarchive content", async () => {
    await expect(importBackupRecipient("invalid", provider)).rejects.toThrow();
    await expect(importBackupRecipient(key.privateKey.export({ type: "pkcs8", format: "pem" }).toString(), provider)).rejects.toThrow();
    await expect(encryptBackup(new TextEncoder().encode("<html>error</html>").buffer, recipient, provider)).rejects.toThrow();
  });
});
