import type { MetadataRoute } from "next";

/**
 * The site stays crawlable as before. Platform Preview links are private and
 * also send `X-Robots-Tag: noindex`; listing the prefix here keeps well-behaved
 * crawlers from requesting them at all. The public demonstration under
 * /preview is likewise kept out of search results.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ allow: "/", disallow: ["/preview", "/preview-link/"], userAgent: "*" }],
  };
}
