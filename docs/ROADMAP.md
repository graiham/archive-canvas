# Archive Canvas — build roadmap
Updated 23 December 2026. Target estimates are focused engineering effort, not guaranteed calendar delivery. Progress and tests are recorded in Git; future work chooses the next unblocked milestone without waiting for cosmetic decisions.

## Product promise
A free, local-first visual audit of every connected device and account; explain feasible redistribution and show net savings before asking for payment. The user's originals and credentials never need to be uploaded to Archive Canvas. The migration executor is separate from the optimiser: preview cannot mutate data.

| Phase | Target | Deliverable / acceptance gate |
|---|---|---|
| 0 · financial model | Today–2 days | Compare 1/3/5-year net cost and no-action baseline, upfront and break-even, no-hardware filter, explicit single-copy opt-in. Keep existing animation and responsive client. |
| 1 · desktop alpha | Days 3–7 | Reuse V2 UI with a local Python service; volume discovery, read-only scan, inventory import, real account and byte identities, CLI progress/receipt adapter. No destructive actions. Test on macOS with actual drive. |
| 2 · connected audit | Weeks 2–3 | Dropbox and Google read-only auth, quota + paginated inventory, local and NAS inventory, import existing iCloud inventory; separate unknown access from modification date. Credential storage in OS keychain; disconnect and revoke. |
| 3 · migration alpha | Weeks 3–4 | Immutable per-file plan, disk/cloud transfer adapters, resume/retry, source identity verification, destination digest/readback, searchable portable catalogue, restore dry run and actual round trip. Explicit review before any source removal. |
| 4 · paid pilot | Weeks 5–6 | Signed macOS build, guided onboarding, real price/locale currency data, object storage restore estimates, backup rules, plan review, user testing, one-time setup funnel and clear refund/terms. |
| 5 · monitoring beta | Weeks 7–8 | Read-only health monitoring, configurable target and schedules, restore tests, offline volume handling, backup recommendations, and optional paid managed migrations; no silent deletion. |
| 6 · advanced managed | Weeks 9–12+ | Windows and mobile pilots, on-demand cross-provider restore, virtual namespace experiments, affiliate disclosure and pricing integrations; separate research from shipped functionality. |

## Decision policy
- Hard constraints: stable identity, exact byte verification, protected files, capacity, user policies, independent backup locations; unknown access stays unknown. Never infer meaningful access from a background indexer.
- Compare recurring charges plus upfront hardware/setup over selected horizon. No-action is a legitimate outcome and must disclose unmet capacity targets. Separate storage-only projections from expected restore/request, minimum duration, electricity, taxes, migration bandwidth and maintenance. No seller relationship affects ranking.
- Max saving minimises total modeled cost; Optimal trades protection and accessibility; cloud + savings prioritises online presence; max protection prioritises independent copies. Every proposal should expose the alternatives and assumptions.
- One-copy archive is an explicitly acknowledged risk, not a verified redundant backup. Provider internal redundancy is not independent user-controlled copies. Two cloud accounts are not necessarily independent unless distinct providers/credentials and failure domains.
- Only after verified copies and exact current source identity can an explicit removal review proceed. No automatic permanent deletion until separately designed, tested and authorized. Never change paid plans automatically.
- Restore catalogue must remain readable offline and have independently backed-up manifests, checksums, original paths, dates, revisions and provider locators. Native cloud documents and Photos edits/Live Photos require provider-specific handling.

## Build order and autonomy
Ship one bounded, tested change at a time. Preserve the running pilot and private site audience, use branches/PRs when appropriate, never commit credentials, personal inventory, account names or absolute user paths. No purchases, real migrations, source removals, new paid services or public release without explicit approval. Escalate only for genuine access, signing, credentials, or product safety decisions. Report milestone, commit/PR, tests and blocker. Use Sydney for relay if available; otherwise send scheduled progress in this chat. 

## Development log
- 23 Dec: fixed Max saving ranking to compare all candidate routes by net cost over selected horizon, including no-action. Default one year, added no-hardware and explicit single-copy controls, dual independent cloud archive candidate, break-even and 1/3/5-year estimates. Regression tests cover removed drives, cost horizon and copy-policy opt-in. Prototype only; no actual transfers or billing changed.
- 23 Dec (next iteration): connection-helper alpha and real inventory view: local rclone sign-ins for Google Drive, Dropbox and OneDrive, local metadata scan for mounted volumes, existing iCloud video CSV import. Real browser inventory supports actual byte sizes, date/age proxy, verified-access-only heat, source tabs and search. JSON/CSV stays in browser memory; no uploads. Google uses read-only scope; Dropbox default consent may be broader and is explicitly disclosed. Live OAuth and macOS setup require user testing. Real-data redistribution engine wiring remains next; no synthetic plan is presented as a real recommendation.
