import type { Metadata } from "next";
import { Fraunces, Inter, Lora, Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";

/**
 * The public preview: the real SAVE ministry, staff and donor surfaces,
 * rendered from sanitized demonstration content with no sign-in. The ministry
 * and donor surfaces use Lora and Plus Jakarta Sans; the staff workspace uses
 * Fraunces and Inter, so both pairs load. The sans default matches the signed-in
 * pages; the staff shell sets its own. No page may be indexed or cached;
 * next.config.mjs sends the same in the response headers.
 */
const lora = Lora({ subsets: ["latin"], variable: "--font-auth-serif" });
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-auth-sans",
});
const saveDisplay = Fraunces({
  axes: ["SOFT", "WONK", "opsz"],
  display: "swap",
  subsets: ["latin"],
  variable: "--font-save-display",
});
const saveSans = Inter({
  display: "swap",
  subsets: ["latin"],
  variable: "--font-save-sans",
});

export const metadata: Metadata = {
  robots: {
    follow: false,
    googleBot: { follow: false, index: false, noimageindex: true },
    index: false,
    nocache: true,
  },
  title: "SAVE Demonstration",
};

export default function PreviewLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className={`${lora.variable} ${jakarta.variable} ${saveDisplay.variable} ${saveSans.variable} min-h-screen bg-[#F9F6F0] font-[family-name:var(--font-auth-sans)] text-[#1A4480]`}
    >
      {children}
    </div>
  );
}
