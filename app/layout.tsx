import type { Metadata } from "next";
import "./globals.css";
import { DM_Sans, Lora } from "next/font/google";
import { UIStateProvider } from "./components/ui-state-provider";

const textFont = DM_Sans({ subsets: ["latin"], variable: "--font-text", display: "swap" });
const displayFont = Lora({ subsets: ["latin"], variable: "--font-display", display: "swap" });

export const metadata: Metadata = {
  title: "Nawasena Stay — Menginap di Jawa Timur",
  description: "Nawasena Stay, prototipe pemesanan penginapan di Jawa Timur. Cari tanggal, bandingkan kamar, dan tinjau konfirmasi reservasi.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id" data-scroll-behavior="smooth">
      <body className={`${textFont.variable} ${displayFont.variable}`}><UIStateProvider>{children}</UIStateProvider></body>
    </html>
  );
}
