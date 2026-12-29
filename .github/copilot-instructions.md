# Teameet Copilot Code Review Instructions

## Scope (v1 Only)
- Valid application code lives exclusively under:
  - `apps/v1_api`: NestJS backend + Prisma (`apps/v1_api/prisma`)
  - `apps/v1_web`: Next.js App Router frontend
  - `apps/v1_ios`: iOS native shell + Widget/Live Activity extensions
  - `apps/v1_android`: Android native shell + Widget extensions
- Do not suggest patterns from removed legacy v0 apps (`apps/api`, `apps/web`).

## Language & Tone
- Write review comments in concise, direct Korean with concrete root cause and actionable fixes.
- Focus on real correctness, security, data-integrity, concurrency, migration, and runtime regressions; avoid stylistic nitpicks.

## Key Repository Invariants
- **Backend (`apps/v1_api`)**:
  - Global prefix is `/api/v1`; `ValidationPipe` runs with `whitelist: true` and `forbidNonWhitelisted: true`.
  - Prisma schema edits must include matching migration files under `apps/v1_api/prisma/migrations/`.
  - Auth/authz must be enforced in both route guards (`V1AuthGuard`, `AdminContextService`) and service-layer ownership/role checks.
- **iOS (`apps/v1_ios`)**:
  - `apps/v1_ios/project.yml` is the source of truth; `Teameet.xcodeproj` and `Config/Version.generated.xcconfig` are gitignored generated files.
  - `WidgetStore` intentionally persists state in an App Group JSON file (`widget.state.v1.json`) under cross-process `flock(LOCK_EX)` instead of `UserDefaults.synchronize()` (which reliably returns false negatives on physical iPhones).
  - One-time migration from legacy `0.1.9` App Group `UserDefaults` key `widget.state.v1` runs only when `widget.state.v1.json` does not exist yet, and removes the legacy key only after an atomic file write succeeds. Steady-state `read()` must not rewrite the file or touch `UserDefaults`.
- **Release & CI Policy**:
  - `dev` pushes deploy immediately to alpha; `main` pushes deploy to production (user-only promotion).
  - Changes under `apps/v1_api/`, `apps/v1_web/`, `deploy/`, `.github/workflows/`, or `scripts/release/` require a `.changeset/*.md` file for `dev` PRs (`apps/v1_ios/` alone does not).
