import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

import { createClient } from "@supabase/supabase-js";

import {
  asCurrentStage,
  asReviewView,
  parseDemonstration,
  type Demonstration,
  type PreviewStage,
} from "@/lib/preview-demonstration";
import type { Database } from "@/lib/supabase/types";
import {
  publicPreviewSubject,
  type PreviewSubject,
} from "@/lib/preview-view-model";

/**
 * The public preview: /preview and its three perspectives, open to anyone
 * without a sign-in, for as long as it is switched on.
 *
 * It reads one row, public.public_preview, with the public key and no session,
 * so row-level security decides what it sees: the sanitized demonstration while
 * the row is enabled, and nothing once it is not. It never reads a real
 * organization, application, document or Brief, and it has no way to write.
 *
 * Two switches turn it off, and either is enough:
 *   - the row:  update public.public_preview set enabled = false;
 *   - the app:  PUBLIC_PREVIEW_ENABLED=false
 */
export type PublicPreview = {
  demo: Demonstration;
  /** True in the private review view: the screens appear as in real use. */
  review: boolean;
  /**
   * "current": the ministry's real, verified position, with nothing simulated.
   * "demo": the whole process completed, with illustrative results.
   */
  stage: PreviewStage;
  subject: PreviewSubject;
};

/** 32 random bytes in base64url, like a Platform Preview token. */
const REVIEW_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

/** True only for the key whose SHA-256 the content holds. */
export function reviewKeyMatches(key: unknown, storedHash: string | null) {
  if (typeof key !== "string" || !REVIEW_KEY_PATTERN.test(key) || !storedHash) {
    return false;
  }
  const given = createHash("sha256").update(key, "utf8").digest();
  const stored = Buffer.from(storedHash, "hex");
  return stored.length === given.length && timingSafeEqual(given, stored);
}

export function publicPreviewSwitchedOn(
  value: string | undefined = process.env.PUBLIC_PREVIEW_ENABLED,
) {
  return value?.trim().toLowerCase() !== "false";
}

/**
 * Without a review key: the labelled public demonstration. With the private
 * review key: the same content shown as in real use, for the founder's own
 * review (asReviewView). A wrong key opens nothing.
 *
 * `stage` chooses the Current Stage (the real position) or the completed
 * demonstration; a content row without a Current Stage opens none.
 */
export async function loadPublicPreview(
  reviewKey?: string,
  stage: PreviewStage = "demo",
): Promise<PublicPreview | null> {
  if (!publicPreviewSwitchedOn()) {
    return null;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return null;
  }

  const client = createClient<Database>(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data } = await client
    .from("public_preview")
    .select("content")
    .eq("id", 1)
    .maybeSingle();

  const base = data ? parseDemonstration(data.content) : null;
  if (!base) {
    return null;
  }

  const review = reviewKey !== undefined;
  if (review && !reviewKeyMatches(reviewKey, base.review_key_hash)) {
    return null;
  }

  const demo =
    stage === "current"
      ? asCurrentStage(base)
      : review
        ? asReviewView(base)
        : base;
  const subject = demo ? publicPreviewSubject(demo, stage) : null;

  return demo && subject ? { demo, review, stage, subject } : null;
}
