<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Project workflow

- Split work by ownership across the Spanish UI, membership and access domain, and payment integrations. Agree API contracts before editing both ends.
- The orchestrator owns dependency changes, cross-module integration, demo verification, and handoff.
- Record open pilot work and its closure test in README.md. Update the corresponding row when resolving a dependency or accepting a scope change.
- Keep the door simulator behind the access contract. The application exchanges identifiers and access deadlines; physical enrollments and fingerprint templates belong to the on-site access system.
- Keep provider payment reconciliation idempotent. Test both expiration and restoration when changing billing or access logic.
