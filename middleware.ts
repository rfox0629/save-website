import { type NextRequest } from "next/server";

import { updateSession } from "@/lib/supabase/middleware";

export async function middleware(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/applications/:path*",
    "/admin/:path*",
    "/portal/:path*",
    "/donors/:path*",
    "/map/:path*",
    "/staff-access",
  ],
};
