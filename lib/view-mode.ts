import { cookies } from "next/headers";

import { getSignedInProfile } from "@/lib/staff-session";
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
  const signedIn = await getSignedInProfile();

  if (!signedIn) {
    return {
      canPreview: false,
      currentViewMode: "admin",
      organizationId: null,
      realRole: null,
      userEmail: null,
      userId: null,
    };
  }

  const { profile, staffStep, user } = signedIn;
  // A deactivated profile keeps its identity and loses every capability,
  // preview mode included (see lib/auth.ts getCurrentUserRole).
  const realRole = profile?.deactivated_at ? null : (profile?.role ?? null);
  // Staff look at the donor library only once they are fully signed in.
  const canPreview = canUsePreviewMode(realRole) && !staffStep;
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
    organizationId: profile?.organization_id ?? null,
    realRole,
    userEmail: user.email ?? null,
    userId: user.id,
  };
}
