import { createHash, timingSafeEqual } from "node:crypto";

export function resolveSignatureSecretKey(configuredSignatureSecretKey: string | undefined, serverKey: string): string {
  return configuredSignatureSecretKey?.trim() || serverKey;
}

export function verifyNotificationSignature(
  payload: { order_id?: unknown; status_code?: unknown; gross_amount?: unknown; signature_key?: unknown },
  signatureSecretKey: string,
): boolean {
  if (
    typeof payload.order_id !== "string" ||
    typeof payload.status_code !== "string" ||
    typeof payload.gross_amount !== "string" ||
    typeof payload.signature_key !== "string"
  ) return false;

  // Midtrans signature_key is a 128-character SHA-512 hex digest. Buffer.from(..., "hex")
  // silently accepts some malformed strings, so reject non-canonical values before decoding.
  if (!/^[a-f\d]{128}$/i.test(payload.signature_key)) return false;

  const expected = createHash("sha512")
    .update(`${payload.order_id}${payload.status_code}${payload.gross_amount}${signatureSecretKey}`)
    .digest("hex");
  const actualBuffer = Buffer.from(payload.signature_key, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}
