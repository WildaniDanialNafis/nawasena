import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../../${path}`, import.meta.url), "utf8");

test("branded payment workspace summarizes invoice, status, methods and redirects to full-page Sandbox checkout", async () => {
  const page = await read("app/pembayaran/page.tsx");
  const client = await read("app/pembayaran/payment-workspace.tsx");
  const css = await read("app/globals.css");
  assert.match(page, /<Suspense fallback=\{<PaymentFallback \/>\}>/);
  for (const marker of ["RINGKASAN TAGIHAN", "PILIHAN PEMBAYARAN", "Virtual Account", "QRIS", "checkout aman", "Perbarui status", "Lihat rincian tagihan"]) {
    assert.ok(client.includes(marker), `Missing branded checkout content: ${marker}`);
  }
  assert.match(client, /destination\.startsWith\("\/payment\/simulation\?order_id="\)/);
  assert.match(client, /window\.location\.assign\(redirect\.toString\(\)\)/);
  assert.match(css, /\.payment-workspace-grid/);
  assert.match(css, /@media \(max-width: 760px\)[\s\S]*?\.payment-workspace-grid/);
  assert.doesNotMatch(client, /window\.open\(|window\.snap\.pay/);
});

test("checkout errors distinguish same-origin, demo-owner and booking-conflict failures", async () => {
  const client = await read("app/pembayaran/payment-workspace.tsx");
  for (const code of ["INVALID_ORIGIN", "BOOKING_NOT_PAYABLE", "BOOKING_CONFLICT"]) assert.ok(client.includes(`result.code === "${code}"`));
  assert.match(client, /Metode pembayaran yang tersedia akan ditampilkan pada checkout Midtrans/);
});
