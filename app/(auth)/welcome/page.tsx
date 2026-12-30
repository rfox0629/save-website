import type { Metadata } from "next";
import Link from "next/link";

import { WelcomeForm } from "@/components/auth/welcome-form";
import { SaveBrand } from "@/components/Nav";

export const metadata: Metadata = {
  robots: { follow: false, index: false },
  title: "Welcome",
};

/** Where an invitation email's link lands: the person chooses a password. */
export default function WelcomePage() {
  return (
    <main className="min-h-screen bg-[#F9F6F0] px-6 py-8 md:px-[52px]">
      <header className="mx-auto flex max-w-6xl items-center py-4">
        <Link className="no-underline" href="/">
          <SaveBrand />
        </Link>
      </header>

      <section className="mx-auto mt-10 max-w-[460px] rounded-[32px] border border-[#D8D1C3] bg-white p-8 shadow-[0_25px_80px_rgba(26,68,128,0.08)] md:p-10">
        <h1
          className="text-4xl text-[#1A4480]"
          style={{ fontFamily: "var(--font-auth-serif)" }}
        >
          Welcome to SAVE
        </h1>
        <WelcomeForm />
      </section>
    </main>
  );
}
