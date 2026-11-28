export function contentSecurityPolicy(nonce: string, development = false) {
  // AdSense uses these Google-owned endpoints for ad frames and requests.
  // Scripts remain nonce-based; arbitrary inline JavaScript/eval stays blocked.
  const adSources = "https://*.googlesyndication.com https://*.doubleclick.net https://*.googleadservices.com https://*.googletagservices.com https://*.google.com";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval'${development ? " 'unsafe-eval'" : ""}`,
    // React style attributes and consented Google Fonts require these sources.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    `img-src 'self' blob: data: ${adSources}`,
    `connect-src 'self' ${adSources}${development ? " ws: wss:" : ""}`,
    `frame-src 'self' ${adSources}`,
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(!development ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}
