# YTOUDown

A pnpm monorepo with two deployable apps and a set of shared packages.

## Structure

```
.
├── apps/
│   ├── web/     → Frontend (Vite + React). Deploy this to Vercel.
│   └── api/     → Backend (Express + yt-dlp/ffmpeg). Deploy this to
│                  Render/Railway/Fly/a VPS — it needs system binaries,
│                  so it CANNOT run on Vercel serverless functions.
├── packages/
│   ├── api-zod/          → Shared Zod schemas/types used by api-server.
│   ├── api-client-react/ → React Query client used by the frontend.
│   ├── api-spec/         → OpenAPI spec + codegen config for the above two.
│   └── db/                → Drizzle ORM schema (Postgres), for future use.
├── package.json           → Workspace root scripts (build, typecheck).
├── pnpm-workspace.yaml     → Workspace package globs + dependency catalog.
├── vercel.json             → Vercel build config for apps/web.
├── render.yaml              → Render deploy config for apps/api.
├── tsconfig.base.json / tsconfig.json → Shared TypeScript config.
```

## Deploying the frontend to Vercel

1. Import this repo in Vercel.
2. Leave the **Root Directory** as the repo root (do **not** set it to
   `apps/web` — the workspace needs the root `pnpm-workspace.yaml` and
   `packages/*` to resolve `workspace:*` dependencies).
3. Vercel will pick up `vercel.json` automatically:
   - Install: `pnpm install`
   - Build: `pnpm --filter @workspace/web build`
   - Output directory: `apps/web/dist/public`
4. Set `VITE_API_URL` as an environment variable in Vercel to point at your
   deployed API server (see below). Leave it empty only if you're serving
   both from the same origin.

## Deploying the backend

`apps/api` needs `yt-dlp` and `ffmpeg` installed as system binaries, so it
must run somewhere that supports Docker/VMs — Render, Railway, Fly.io, or
any VPS. `render.yaml` is already configured for Render:

```
docker build -f apps/api/Dockerfile .   # build context must be the repo root
```

## Local development

```bash
corepack enable
pnpm install
pnpm --filter @workspace/web dev     # frontend dev server
pnpm --filter @workspace/api dev     # backend dev server
```

## What changed from the original layout

- `artifacts/ytdown` → `apps/web`, `artifacts/api-server` → `apps/api`
  (package names `@workspace/ytdown`/`@workspace/api-server` → `@workspace/web`/`@workspace/api`).
- `lib/*` → `packages/*` (package names unchanged).
- Removed `artifacts/mockup-sandbox` (an unused design sandbox), `attached_assets`
  (pasted planning notes, not used by any source file), `scripts` (a placeholder
  "hello world" package), and Replit-only files (`.replit`, `.replitignore`,
  `replit.nix`, `replit.md`, `.replit-artifact/`) — none of these are needed
  to build or deploy the app.
- All path references (`pnpm-workspace.yaml`, `vercel.json`, `render.yaml`,
  `tsconfig.json` references, the API `Dockerfile`, `.dockerignore`) were
  updated to match, and `pnpm install` / `pnpm build` / `pnpm typecheck` were
  re-verified against the new layout.
