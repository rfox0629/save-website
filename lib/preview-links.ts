import "server-only";

import { createHash, randomBytes } from "node:crypto";

import {
  parseDemonstration,
  type Demonstration,
} from "@/lib/preview-demonstration";
import {
  isWellFormedPreviewToken,
  previewLinkState,
  type PreviewScope,
} from "@/lib/preview-links-shared";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Applications, Organizations } from "@/lib/supabase/types";

export function generatePreviewToken() {
  return randomBytes(32).toString("base64url");
}

export function hashPreviewToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export type ResolvedPreview = {
  application: Pick<
    Applications,
    "created_at" | "cycle_year" | "id" | "status" | "updated_at"
  > | null;
  demonstration: Demonstration | null;
  expiresAt: string;
  linkId: string;
  organization: Organizations;
  scope: PreviewScope;
};

/**
 * The only way into a preview. It answers null, and the route a plain 404,
 * for a malformed, unknown, revoked or expired token alike, so a probe learns
 * nothing about which links exist. The token is never logged or stored; only
 * its hash is compared.
 */
export async function resolvePreviewToken(
  token: unknown,
  expectedScope?: PreviewScope,
): Promise<ResolvedPreview | null> {
  if (!isWellFormedPreviewToken(token)) {
    return null;
  }

  const admin = createAdminClient();
  const { data: link } = await admin
    .from("preview_links")
    .select("id, scope, organization_id, expires_at, revoked_at")
    .eq("token_hash", hashPreviewToken(token))
    .maybeSingle();

  if (!link || previewLinkState(link) !== "active") {
    return null;
  }

  if (expectedScope && link.scope !== expectedScope) {
    return null;
  }

  const [{ data: organization }, { data: application }, { data: demo }] =
    await Promise.all([
      admin
        .from("organizations")
        .select("*")
        .eq("id", link.organization_id)
        .maybeSingle(),
      admin
        .from("applications")
        .select("id, status, created_at, updated_at, cycle_year")
        .eq("organization_id", link.organization_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      admin
        .from("preview_demonstrations")
        .select("content")
        .eq("organization_id", link.organization_id)
        .maybeSingle(),
    ]);

  if (!organization) {
    return null;
  }

  await admin
    .from("preview_links")
    .update({ last_opened_at: new Date().toISOString() })
    .eq("id", link.id);

  return {
    application: application ?? null,
    demonstration: demo ? parseDemonstration(demo.content) : null,
    expiresAt: link.expires_at,
    linkId: link.id,
    organization: organization as Organizations,
    scope: link.scope,
  };
}
