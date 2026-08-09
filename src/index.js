/**
 * Entra External ID (CIAM) login proxy — a Cloudflare Worker that replaces
 * Azure Front Door for a custom sign-in domain.
 *
 * It impersonates AFD towards the ciamlogin.com origin (injecting the
 * `X-Azure-FDID` header and preserving the custom-domain Host), then rewrites
 * the response so the browser only ever sees the proxy domain.
 *
 * Configuration comes entirely from Worker vars (see wrangler.toml):
 *   ORIGIN_HOST    - the tenant's ciamlogin host, e.g. "contoso.ciamlogin.com"
 *   FD_ID          - any GUID; Entra does not validate the value
 *   CUSTOM_DOMAIN  - the verified custom URL domain, e.g. "login.contoso.com"
 *
 * The tool that stamps this response header lets EEID Studio detect that a
 * domain is served by the Worker (as opposed to Front Door).
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const proxyDomain = url.hostname;
    const clientIP = request.headers.get("CF-Connecting-IP") || "127.0.0.1";

    // Point the origin request directly at ciamlogin.com.
    const originUrl = new URL(request.url);
    originUrl.hostname = env.ORIGIN_HOST;
    originUrl.port = "443";

    // Clone and modify headers to mimic AFD -> origin.
    const headers = new Headers(request.headers);

    // Preserve the custom domain as Host (AFD "preserve host header").
    headers.set("Host", env.CUSTOM_DOMAIN);

    // AFD headers the origin expects.
    headers.set("X-Azure-FDID", env.FD_ID);
    headers.set("X-Forwarded-For", clientIP);
    headers.set("X-Forwarded-Host", env.CUSTOM_DOMAIN);
    headers.set("X-Forwarded-Proto", "https");
    headers.set("X-Azure-SocketIP", clientIP);
    headers.set("X-Azure-ClientIP", clientIP);
    headers.set("X-FD-HealthProbe", "0");

    // Strip Cloudflare fingerprint headers.
    headers.delete("CF-Connecting-IP");
    headers.delete("CF-IPCountry");
    headers.delete("CF-RAY");
    headers.delete("CF-Visitor");
    headers.delete("CF-Worker");
    headers.delete("CDN-Loop");
    headers.delete("cf-ew-via");
    headers.delete("cf-ew-preview-server");

    // Fetch from origin without following redirects, so 302s can be rewritten.
    const response = await fetch(originUrl.toString(), {
      method: request.method,
      headers,
      body:
        request.method !== "GET" && request.method !== "HEAD"
          ? request.body
          : undefined,
      redirect: "manual",
    });

    // Rewrite response headers.
    const responseHeaders = new Headers();
    for (const [key, value] of response.headers.entries()) {
      if (key.toLowerCase() === "set-cookie") {
        // Handled separately below.
        continue;
      }
      if (key.toLowerCase() === "location") {
        // Rewrite redirects from the custom domain back to the proxy domain.
        responseHeaders.set(
          key,
          value.replaceAll(env.CUSTOM_DOMAIN, proxyDomain),
        );
      } else {
        responseHeaders.append(key, value);
      }
    }

    // Rewrite Set-Cookie domains (Workers expose raw headers via iteration).
    const rawHeaders = [...response.headers];
    for (const [key, value] of rawHeaders) {
      if (key.toLowerCase() === "set-cookie") {
        const rewritten = value
          .replaceAll(`domain=.${env.CUSTOM_DOMAIN}`, `domain=.${proxyDomain}`)
          .replaceAll(`domain=${env.CUSTOM_DOMAIN}`, `domain=${proxyDomain}`);
        responseHeaders.append("set-cookie", rewritten);
      }
    }

    // Fingerprint so EEID Studio can detect the Worker bypass.
    responseHeaders.set("X-Proxy-Status", response.status.toString());

    // Rewrite domain references in HTML/JSON/JS bodies.
    const contentType = response.headers.get("content-type") || "";
    if (
      contentType.includes("text/html") ||
      contentType.includes("application/json") ||
      contentType.includes("javascript")
    ) {
      let body = await response.text();
      body = body.replaceAll(env.CUSTOM_DOMAIN, proxyDomain);
      body = body.replaceAll(
        `"sCookieDomain":"${env.CUSTOM_DOMAIN}"`,
        `"sCookieDomain":"${proxyDomain}"`,
      );

      return new Response(body, {
        status: response.status,
        statusText: response.statusText,
        headers: responseHeaders,
      });
    }

    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers: responseHeaders,
    });
  },
};
