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
