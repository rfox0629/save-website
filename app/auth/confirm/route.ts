import { type NextRequest, NextResponse } from "next/server";

import { getPathForRole } from "@/lib/auth";
import { safeRedirectPath } from "@/lib/safe-redirect";
import { createClient } from "@/lib/supabase/server";
import type { Profile } from "@/lib/supabase/types";

/**
 * A redirect to a path on this site, sent as a relative Location so the
 * browser stays on the host it came in on. The session cookie set here belongs
 * to that host; an absolute URL built from `request.url` can name another one
 * (a server started on 127.0.0.1 reports itself as localhost), and the person
 * would arrive signed out. `path` is always a same-site path.
 */
function redirectToPath(path: string) {
  return new NextResponse(null, { headers: { Location: path }, status: 307 });
}

export async function GET(request: NextRequest) {
  const requestUrl = new URL(request.url);
  const code = requestUrl.searchParams.get("code");
  let next = safeRedirectPath(requestUrl.searchParams.get("next"));

  if (code) {
    const supabase = createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      const query = new URLSearchParams({ message: "invalid-link" });
      if (next) {
        query.set("redirectTo", next);
      }

      return redirectToPath(`/login?${query.toString()}`);
    }

    if (!next || next === "/auth/confirm") {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (user) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", user.id)
          .maybeSingle();

        next = getPathForRole((profile as Pick<Profile, "role"> | null)?.role);
      }
    }
  }

  return redirectToPath(next ?? "/portal");
}
