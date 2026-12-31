import { redirect } from "next/navigation";

import { getPathForRole } from "@/lib/auth";
import { getBriefLibrary } from "@/lib/brief-access";
import { getViewerContext } from "@/lib/view-mode";

/**
 * The donor library and comparison: a donor, or staff looking at the library as
 * a donor sees it. A page builds from these Briefs only what it displays
 * (review item N24).
 */
export async function requireDonorLibrary() {
  const viewer = await getViewerContext();

  if (!viewer.userId || !viewer.realRole) {
    redirect("/login");
  }

  if (
    viewer.realRole !== "donor" &&
    !(viewer.canPreview && viewer.currentViewMode === "donor")
  ) {
    redirect(getPathForRole(viewer.realRole));
  }

  return {
    briefs: await getBriefLibrary(),
    canPreview: viewer.canPreview,
    currentViewMode: viewer.currentViewMode,
    userEmail: viewer.userEmail,
  };
}

/** Who may open the full Brief: a donor, or fully signed-in SAVE staff. */
export async function getBriefReader() {
  const viewer = await getViewerContext();

  return {
    canReadFull: viewer.realRole === "donor" || viewer.canPreview,
    isSignedIn: viewer.userId !== null,
    seesLibrary: viewer.currentViewMode === "donor",
  };
}
