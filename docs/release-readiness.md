# Release Readiness Checklist

Use this checklist for the first public open-source release and near-term stabilization work.

## Public Docs

- README describes the current app without overclaiming multiplayer hardening.
- `CONTRIBUTING.md` explains setup, validation, branch, commit, issue, and pull request expectations.
- `SECURITY.md` gives project-specific vulnerability reporting guidance.
- `CODE_OF_CONDUCT.md` sets basic participation expectations.
- License remains MIT with the current project copyright.

## Validation

- `npm run validate` passes on the release branch.
- `npm run qa:local` passes on the release branch.
- `npm run qa` passes the local and online browser flows on the release branch.
- `.github/workflows/release-validation.yml` runs the release gate in CI with Node from `.nvmrc`, `npm ci`, dependency audit, `npm run validate`, and Playwright QA for hot-seat and online-room play.
- Documentation-only changes have their changed Markdown inspected.

## Gameplay Scope

- Current playable flow in `src/App.tsx` remains stable.
- Pure engine migration in `src/lib/engine.ts` is not required for the first public release unless validation proves the current path is untenable.
- Online room checks cover concurrent join, stale actions, redacted snapshots, host and guest departure, and refresh recovery.
- No real-money gambling, wagering, payouts, or gambling-service integrations are added.

## Release Notes

- List notable gameplay, docs, test, and dependency changes.
- Call out known limitations directly.
- Link to validation results when available.
- Keep the Node version, one-process room lifecycle, and HTTPS hosting requirements visible.
- Verify the served client and room API share the same origin before announcing a public app URL.

## Deferred Work

- Full pure-engine migration.
- Durable rooms and multi-process coordination if required by a future deployment.
- README visual polish, screenshots, and live-app presentation details.
