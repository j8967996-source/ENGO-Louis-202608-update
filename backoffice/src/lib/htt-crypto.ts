// HTT 帳號密碼加密 (AES-256-GCM)
//
// 為什麼要加密: HTT 帳密存 DB, 萬一 DB dump 外流也不能直接拿去登入 HTT.
// Master key 放 env var (HTT_ENCRYPTION_KEY), 32 bytes hex (= 64 hex 字元).
//
// 產 master key: openssl rand -hex 32
//
// 格式: base64( iv[12] | authTag[16] | ciphertext )

import { randomBytes, createCipheriv, createDecipheriv } from "crypto";

const ALGO = "aes-256-gcm";
const IV_LEN = 12;
const TAG_LEN = 16;

function getKey(): Buffer {
  const hex = process.env.HTT_ENCRYPTION_KEY;
  if (!hex) {
    throw new Error("HTT_ENCRYPTION_KEY 未設定 (在 .env.local 加: openssl rand -hex 32)");
  }
  if (hex.length !== 64) {
    throw new Error("HTT_ENCRYPTION_KEY 長度錯誤, 必須是 64 hex 字元 (32 bytes)");
  }
  return Buffer.from(hex, "hex");
}

export function encrypt(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv(ALGO, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString("base64");
}

export function decrypt(ciphertextB64: string): string {
  const key = getKey();
  const buf = Buffer.from(ciphertextB64, "base64");
  const iv = buf.subarray(0, IV_LEN);
  const authTag = buf.subarray(IV_LEN, IV_LEN + TAG_LEN);
  const encrypted = buf.subarray(IV_LEN + TAG_LEN);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
}
