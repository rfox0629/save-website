import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const API = path.join(__dirname, "../../app/api");
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

/** Routes that are not for staff: the ministry's own, and a respondent's. */
const OTHER_ROUTES = [
  "status/[applicationId]",
  "voice-alignment/[token]/response",
];

/**
 * Every staff route in app/api with each method it answers, read from the
 * files themselves, so a new route is always part of the permission tests.
 */
export function staffRoutes(applicationId: string, organizationId: string) {
  const ids: Record<string, string> = {
    applications: applicationId,
    organizations: organizationId,
    vetting: applicationId,
  };

  return readdirSync(API, { encoding: "utf8", recursive: true })
    .filter((file) => path.basename(file) === "route.ts")
    .map((file) => path.dirname(file))
    .filter((route) => !OTHER_ROUTES.includes(route))
    .sort()
    .flatMap((route) => {
      const source = readFileSync(path.join(API, route, "route.ts"), "utf8");
      const url = `/api/${route
        .split("/")
        .map((segment, index, segments) =>
          segment.startsWith("[")
            ? (ids[segments[index - 1]] ?? UNKNOWN_ID)
            : segment,
        )
        .join("/")}`;

      return Array.from(
        source.matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g),
        ([, method]) => ({ method, url }),
      );
    });
}

/** Every staff page, for the application under test. */
export function staffPages(applicationId: string) {
  return [
    "/dashboard",
    "/dashboard/reassessments",
    "/dashboard/security",
    "/admin/staff",
    "/admin/donor-requests",
    "/map",
    "/applications/compare",
    `/applications/${applicationId}`,
    `/applications/${applicationId}/brief`,
    `/applications/${applicationId}/brief/export`,
    `/applications/${applicationId}/brief/review`,
    `/applications/${applicationId}/voice-alignment`,
  ];
}
