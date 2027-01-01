export type ApiResponse = {
  success?: boolean;
  message?: string;
  admin?: { default_route?: unknown; [key: string]: unknown };
  payment?: { status?: string | null; [key: string]: unknown };
  [key: string]: unknown;
};

/** Parse and validate the shared envelope of same-origin JSON API responses. */
export async function readApiResponse(response: Response): Promise<ApiResponse> {
  const value: unknown = await response.json();
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Respons server memiliki format JSON yang tidak valid.");
  }
  const envelope = value as Record<string, unknown>;
  if (envelope.success !== undefined && typeof envelope.success !== "boolean") {
    throw new Error("Respons server memiliki status yang tidak valid.");
  }
  if (envelope.message !== undefined && typeof envelope.message !== "string") {
    throw new Error("Respons server memiliki pesan yang tidak valid.");
  }
  for (const key of ["admin", "payment"]) {
    const field = envelope[key];
    if (field !== undefined && field !== null && (typeof field !== "object" || Array.isArray(field))) {
      throw new Error(`Data ${key} pada respons server tidak valid.`);
    }
  }
  return envelope as ApiResponse;
}
