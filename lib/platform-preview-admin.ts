import "server-only";

import { previewLinkState } from "@/lib/preview-links-shared";
import { createAdminClient } from "@/lib/supabase/admin";
import type { PreviewLink } from "@/lib/supabase/types";

export type PlatformPreviewMinistry = {
  hasDemonstration: boolean;
  id: string;
  name: string;
};

export type PlatformPreviewLinkRow = Pick<
  PreviewLink,
  "created_at" | "created_by_name" | "expires_at" | "id" | "label" | "scope"
> & { state: ReturnType<typeof previewLinkState> };

/**
 * What the administrator's Platform Preview panel needs. Called only from the
 * dashboard after the page has confirmed an administrator; it returns no
 * token, only each link's hash-free summary.
 */
export async function getPlatformPreviewData(): Promise<{
  links: PlatformPreviewLinkRow[];
  ministries: PlatformPreviewMinistry[];
}> {
  const admin = createAdminClient();
  const [{ data: organizations }, { data: demonstrations }, { data: links }] =
    await Promise.all([
      admin
        .from("organizations")
        .select("id, legal_name")
        .order("legal_name", { ascending: true }),
      admin.from("preview_demonstrations").select("organization_id"),
      admin
        .from("preview_links")
        .select(
          "id, scope, label, created_at, created_by_name, expires_at, revoked_at",
        )
        .order("created_at", { ascending: false })
        .limit(25),
    ]);

  const withDemo = new Set(
    (demonstrations ?? []).map((row) => row.organization_id),
  );
  const ministries = (organizations ?? [])
    .map((org) => ({
      hasDemonstration: withDemo.has(org.id),
      id: org.id,
      name: org.legal_name,
    }))
    // Ministries with a prepared demonstration first, so USA Missionaries leads.
    .sort((a, b) => Number(b.hasDemonstration) - Number(a.hasDemonstration));

  return {
    links: (links ?? []).map(({ revoked_at, ...link }) => ({
      ...link,
      state: previewLinkState({ expires_at: link.expires_at, revoked_at }),
    })),
    ministries,
  };
}
