import { cookies } from "next/headers";

import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/supabase/types";
import {
  canUsePreviewMode,
  VIEW_MODE_COOKIE,
  type ViewMode,
} from "@/lib/view-mode-shared";

type ViewerContext = {
  canPreview: boolean;
  currentViewMode: ViewMode;
  organizationId: string | null;
  realRole: Profile["role"] | null;
  userEmail: string | null;
  userId: string | null;
};

/**
 * Staff can look at the donor library as a donor sees it. There is no sample
 * ministry to show them, so anything else, including a "ministry" value left
 * in the cookie from before, means the staff workspace.
 */
function normalizeViewMode(value: string | null | undefined): ViewMode {
  return value === "donor" ? "donor" : "admin";
}

export async function getViewerContext(): Promise<ViewerContext> {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      canPreview: false,
      currentViewMode: "admin",
      organizationId: null,
      realRole: null,
      userEmail: null,
      userId: null,
    };
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("organization_id, role, deactivated_at")
    .eq("id", user.id)
    .maybeSingle();
  const resolvedProfile = profile as
    | (Pick<Profile, "organization_id" | "role"> & {
        deactivated_at?: string | null;
      })
    | null;
  // A deactivated profile keeps its identity and loses every capability,
  // preview mode included (see lib/auth.ts getCurrentUserRole).
  const realRole = resolvedProfile?.deactivated_at
    ? null
    : (resolvedProfile?.role ?? null);
  const canPreview = canUsePreviewMode(realRole);
  const storedMode = normalizeViewMode(cookies().get(VIEW_MODE_COOKIE)?.value);

  return {
    canPreview,
    currentViewMode: canPreview
      ? storedMode
      : realRole === "donor"
        ? "donor"
        : realRole === "ministry"
          ? "ministry"
          : "admin",
    organizationId: resolvedProfile?.organization_id ?? null,
    realRole,
    userEmail: user.email ?? null,
    userId: user.id,
  };
}
