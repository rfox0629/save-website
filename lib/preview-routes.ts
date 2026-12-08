// A Map, so a path segment such as "constructor" finds nothing.
const PERSPECTIVE_TITLES = new Map([
  ["donor", "Donor"],
  ["ministry", "Ministry"],
  ["staff", "Staff"],
]);

/**
 * The browser-tab title of a public preview page, ending like every other
 * SAVE title. The Current Stage is the ministry's real position, so it is
 * never called a demonstration; the completed experience always is.
 */
export function previewPageTitle(slot: string, perspective: string) {
  const stage = slot === "current" ? "Current stage" : "Demonstration";
  const who = PERSPECTIVE_TITLES.get(perspective);
  return who ? `${stage} · ${who} · SAVE Standard` : `${stage} · SAVE Standard`;
}

/**
 * The query an old preview address carried (`?view=` and, for a donor Brief,
 * `&slug=`), kept when it redirects to its new address. Anything else is
 * dropped, and both values are limited to the characters a view or slug uses.
 */
export function previewViewQuery(searchParams?: {
  slug?: string;
  view?: string;
}) {
  const query = new URLSearchParams();
  const safe = /^[a-z0-9-]{1,40}$/;

  if (searchParams?.view && safe.test(searchParams.view)) {
    query.set("view", searchParams.view);
  }
  if (searchParams?.slug && safe.test(searchParams.slug)) {
    query.set("slug", searchParams.slug);
  }

  const text = query.toString();
  return text ? `?${text}` : "";
}
