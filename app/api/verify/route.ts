// Hosted runtime must never load the isolated local research verifier.
export async function GET() {
  return Response.json(
    { success: false, message: "Endpoint verifikasi hanya tersedia untuk Research V4 lokal." },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}
