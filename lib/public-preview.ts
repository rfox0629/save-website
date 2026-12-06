import "server-only";

import { createClient } from "@supabase/supabase-js";

import {
  parseDemonstration,
  type Demonstration,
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
  subject: PreviewSubject;
};

export function publicPreviewSwitchedOn(
  value: string | undefined = process.env.PUBLIC_PREVIEW_ENABLED,
) {
  return value?.trim().toLowerCase() !== "false";
}

export async function loadPublicPreview(): Promise<PublicPreview | null> {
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

  const demo = data ? parseDemonstration(data.content) : null;
  const subject = demo ? publicPreviewSubject(demo) : null;

  return demo && subject ? { demo, subject } : null;
}
