# Website: build and deploy

The site is a React app in `packages/site` (Vite, static output). It reads `docs/tested.md` and the BMW chassis and module tables when it is built, so rebuild after editing them.

## Build

```
pnpm install
pnpm site:build        # output: packages/site/dist
pnpm site:dev          # local preview on 127.0.0.1
```

`packages/site/public/_headers` carries the security headers (same-origin only) and the cache rules. It is copied into `dist`.

## Deploy (Cloudflare Pages)

Project: `opendiag`. Public address: `opendiag.endyland.com`.

```
CLOUDFLARE_API_TOKEN="$(security find-generic-password -w -s <keychain item name>)" \
  npx wrangler pages deploy packages/site/dist --project-name opendiag --branch main
```

- The token is read from the macOS Keychain when the command runs. Never print or paste it. Its row is in `~/.claude/CREDENTIALS.md`.
- Ask before changing the Pages project, the custom domain or DNS.

## Custom domain and DNS

Add `opendiag.endyland.com` as a custom domain on the Pages project. The DNS records as they were before this project are saved in [dns-before-opendiag.txt](../archive/ops/dns-before-opendiag.txt). Compare against that file to undo a change.

The web coder overview asks NHTSA (api.nhtsa.gov) for US recalls, sending only make, model and year. It is the one outside address the page policy allows. Never send the VIN.
