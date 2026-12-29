"use client";

import { Button } from "@/components/ui/button";

/**
 * Shown when a portal page cannot read the ministry's records. The page fails
 * rather than open an empty form that could be saved over stored answers.
 */
export default function PortalError() {
  return (
    <main className="min-h-screen bg-[#F9F6F0] px-6 py-10">
      <div className="mx-auto max-w-3xl rounded-[32px] border border-[#D8D1C3] bg-white px-8 py-12 text-center shadow-[0_25px_80px_rgba(26,68,128,0.08)]">
        <h1
          className="text-4xl leading-tight text-[#1A4480]"
          style={{ fontFamily: "var(--font-auth-serif)" }}
        >
          We could not load this page.
        </h1>
        <p className="mt-6 text-lg leading-8 text-[#4F6357]">
          Anything you have saved is still on record. Please try again in a
          moment.
        </p>
        <Button
          className="mt-8 bg-[#1A4480] text-white hover:bg-[#2A5FA0]"
          onClick={() => window.location.reload()}
        >
          Try again
        </Button>
      </div>
    </main>
  );
}
