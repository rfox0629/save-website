/**
 * Baseline response headers for every route. There is no full
 * Content-Security-Policy yet (Next's inline runtime scripts would need nonces);
 * `frame-ancestors` alone stops other sites from framing SAVE pages, which is
 * what clickjacking of the staff approve and publish controls would need.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Platform Preview links carry their access token in the path. They are
      // never indexed, cached, or sent on as a referrer.
      {
        source: "/preview-link/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
      // A Brief can be withdrawn at any moment and is never read from a cache or
      // a search engine (decision M-12). Asking for donor access is an ordinary
      // public page.
      ...[
        "/brief/:path*",
        "/donors",
        "/donors/:path((?!request-access$).+)",
      ].map((source) => ({
        source,
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
        ],
      })),
      // The public demonstration is open to anyone with the address, but it is
      // never indexed or cached, so switching it off takes effect at once.
      ...["/preview", "/preview/:path*"].map((source) => ({
        source,
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
          { key: "Cache-Control", value: "private, no-store, max-age=0" },
          // The private review address carries its key in the path.
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      })),
    ];
  },
};

export default nextConfig;
