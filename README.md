# EEID login proxy (Cloudflare Worker)

Serve your Entra External ID (CIAM) sign-in pages from your own custom domain
**without Azure Front Door**, using a Cloudflare Worker instead.

> Trade-off: the Worker replaces AFD entirely, so the built-in **Google** and
> **Facebook** federations do not work through it. Use **custom OIDC** identity
> providers instead.

## How it works

```
Browser → login.yourdomain.com (Cloudflare Worker)
    ↓ injects X-Azure-FDID + preserves Host
yourtenant.ciamlogin.com (Entra backend accepts it)
    ↓ response (domains/cookies rewritten to the proxy domain)
Browser sees the login page on login.yourdomain.com
```

Entra validates that the Host header matches a verified custom URL domain, but
does not validate the `X-Azure-FDID` value or the source IP — so the Worker can
stand in for Front Door.

## Deploy (one click)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/jasjeetsuri/eeid-login-proxy)

Cloudflare clones this repo into your account, prompts for the three variables
(`ORIGIN_HOST`, `FD_ID`, `CUSTOM_DOMAIN`), then builds and deploys the Worker.
After it deploys, add the route + DNS record (below).

## Deploy (manual)

```bash
npm install
# edit wrangler.toml [vars] and uncomment the [[routes]] block
npx wrangler login
npx wrangler deploy
```

## DNS + route

1. In the Cloudflare zone for your domain, add a **CNAME**: name = your
   subdomain (e.g. `login`), target = `yourtenant.ciamlogin.com`, proxy status
   **Proxied** (orange cloud on — required so the Worker route intercepts).
2. Attach the Worker to `CUSTOM_DOMAIN/*` (the `[[routes]]` block in
   `wrangler.toml`, or a Workers Route / Custom Domain in the dashboard).

## Configuration

| Variable        | Description                                       | Example                    |
| --------------- | ------------------------------------------------- | -------------------------- |
| `ORIGIN_HOST`   | Your tenant's ciamlogin host                      | `contoso.ciamlogin.com`    |
| `FD_ID`         | Any GUID (not validated by Entra)                 | `00000000-0000-…-000000000000` |
| `CUSTOM_DOMAIN` | Domain verified as a custom URL domain in Entra   | `login.contoso.com`        |

## Notes

- `CUSTOM_DOMAIN` **must** be verified as a custom URL domain in Entra External
  ID, or sign-in fails with `AADSTS399265`.
- The Worker stamps an `X-Proxy-Status` response header so EEID Studio can
  detect that a domain is served by the Worker rather than Front Door.
- Once this is live you can delete the Azure Front Door profile — the Worker
  fully replaces it, and the custom-domain verification in Entra is independent.
