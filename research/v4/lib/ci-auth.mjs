import { createPublicKey } from "node:crypto";

// The dedicated CI pilot uses the public key acquired from its disposable local
// container via the Docker socket, never from an unauthenticated server handshake.
export function researchCiAuth(env = process.env) {
  const pem = env.NAWASENA_RESEARCH_CI_PUBLIC_KEY;
  const uuid = env.NAWASENA_RESEARCH_CI_UUID;
  if (pem === undefined && uuid === undefined) return {};
  if (env.DB_HOST !== "127.0.0.1" || env.DB_NAME !== "hotel_booking_research_v4"
    || env.DB_USER !== "research_ci" || !/^\d+$/.test(env.DB_PORT || "")
    || Number(env.DB_PORT) < 1 || Number(env.DB_PORT) > 65535
    || !/^[0-9a-f]{64}$/.test(env.DB_PASSWORD || "")
    || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(uuid || "")
    || !/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\s*$/.test(pem || "")) {
    throw new Error("Refused invalid disposable research CI connection configuration.");
  }
  const key = createPublicKey(pem);
  if (key.asymmetricKeyType !== "rsa") throw new Error("Research CI identity requires an RSA public key.");
  return { serverPublicKey: key.export({ type: "spki", format: "pem" }), allowPublicKeyRetrieval: false };
}
