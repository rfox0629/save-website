import type { Metadata } from "next";
import { Fraunces, Inter, Lora, Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";

/**
 * Platform Preview pages render the ministry portal (Lora and Plus Jakarta
 * Sans) and the staff and donor surfaces (Fraunces and Inter), so both pairs
 * load here. No preview page may be indexed, followed or cached; the response
 * headers in next.config.mjs say the same for crawlers that skip the HTML.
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
  referrer: "no-referrer",
  robots: {
    follow: false,
    googleBot: { follow: false, index: false, noimageindex: true },
    index: false,
    nocache: true,
  },
  title: "SAVE Platform Preview",
};

export default function PlatformPreviewLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div
      className={`${lora.variable} ${jakarta.variable} ${saveDisplay.variable} ${saveSans.variable} min-h-screen bg-[#F9F6F0] text-[#1A4480]`}
    >
      {children}
    </div>
  );
}
