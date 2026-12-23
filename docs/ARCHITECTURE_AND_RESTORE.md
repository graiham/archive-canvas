# Archive Canvas — savings and durable restoration

## Product promise

Reduce recurring storage spend without making valuable files disappear. The user can search one catalogue and request a restore without remembering a provider, account, volume or archive date. The physical bytes may be distributed; the logical library is unified. Optimisation is reversible and policy-driven, not indiscriminate deletion.

## Funnel

1. **Connect & understand:** current monthly subscription cost, currency, paid capacity, provider-reported usage, inventory, existing external disks, account/ownership boundaries.
2. **Set a goal:** desired monthly savings or maximum savings; cloud utilisation target (suggested 50%, adjustable); age, category, protected projects, restore latency and copy policy.
3. **Calculate:** enumerate actual available tiers and eligible moves. Minimise recurring cost subject to live capacity, non-movable data, complete project boundaries, copy independence, restore needs and destination capacity. Compare subscription savings separately from one-time hardware, software and transfer costs. Quote no savings until the proposed tier and provider quota are checked.
4. **Review:** visual cylinders show keep, rebalance, archive and protected bytes. Explain why each folder/file was selected. No exact quota claim based only on logical file sizes.
5. **Execute:** copy -> flush -> validate original identity and bytes -> read back destination -> publish locator and manifest replica -> test restore -> explicit source-removal approval (if chosen) -> verify provider quota -> only then recommend changing plan.
6. **Maintain & restore:** searchable local catalogue remains available without an Internet connection or original provider. The user can pin content, restore an item/project to an original or new location, or request a pending restore when the required drive is disconnected.

## Locator, not a dead shortcut

Every archived logical item gets an immutable archive UUID. Store a provider-neutral, versioned manifest with:
- original account/provider, durable source object ID where available, path/name, capture or modification dates, category, project root and member list;
- original file size and source/content digest; provider-specific checksums kept distinct from SHA-256;
- each verified copy's destination/account ID and volume UUID (not just mount path), relative path/object ID, digest, validation timestamp, last-known availability and independence/failure domain;
- original-file versus edited/sidecar/native-document export status; permissions/ownership flags and whether source removal has actually occurred;
- searchable preview reference (optional, local and privacy-controlled), manifest version and restoration history.

Keep an indexed SQLite catalogue on the Mac, a portable JSON/CSV manifest and offline HTML index on each archive volume, plus an optional encrypted off-site catalogue replica. Never store access tokens in manifests. Paths/metadata may be sensitive; exclude them from telemetry, public repos and plain shared-provider stubs unless the user explicitly opts in. The catalogue must be rebuildable from the replicas even if Archive Canvas disappears.

For ordinary document folders, optionally leave one small, human-readable **Archive locator.txt** and accompanying portable JSON manifest reference at the former project location. Include archive UUID, general destination label, original paths and restoration instructions. A pointer is not an original file, and a locator is not a backup. Never replace a PSD, InDesign, movie or other payload with a fake file using its original extension. For iCloud Photos, third-party placeholders inside the Apple Photos library are not assumed possible; keep searchable thumbnails and metadata in Archive Canvas and reimport originals when requested; albums, edits and sharing semantics may require separate preservation. Google-native documents, shared files, links, versions and special file types require provider-aware export/restore handling.

## Restore contract

- Search original name, folder/client/project, date, category, type, tags and optional preview; show location, backup health, size and whether ready now.
- One click starts a **restore request**, not necessarily an instantaneous download. Prefer an available verified copy that meets the policy; if all copies are offline, queue the request and identify the correct volume or account.
- Destination defaults to an approved restore folder; original-location restoration is optional. Never overwrite an existing file silently. Restore a project with relative paths and required sidecars/assets intact.
- Copy to a temporary location, validate expected content, atomically publish (where supported), and record the restore. Pin/keep restored work if requested. Never delete remaining copies merely because a restore succeeded.
- Missing/corrupt copies are marked unhealthy; use another verified copy or stop and explain. A catalogue/preview alone cannot restore data.

## Roadmap

| Stage | Scope |
| --- | --- |
| A | Existing iCloud archive and read-only multi-cloud inventory; manual source removal. |
| B | Savings planner with editable tiers, headroom and cold-data capacity; durable manifest and catalogue-based restore; GUI locator and project-folder archive. |
| C | Provider-aware file transfer and independently verified copies; scheduled recommendations; encrypted catalogue replication. |
| D | Unified logical namespace / virtual filesystem (platform-specific integration); on-demand hydration, cache eviction, pinned availability, conflict management and policy-driven placement. |

The virtual namespace is a presentation of storage, not pooled raw capacity: provider quotas, minimum redundancy, network availability, API permissions, native-document semantics, shared accounts and failure domains determine what can actually be stored. Never treat two folders on the same drive or two synced mirrors of the same provider account as independent backups. Prefer explicit safety targets over maximising copy count indefinitely.

**Success metrics:** monthly savings confirmed after quota reconciliation, percentage of archived items with portable locators and verified copies, zero unapproved source removals, time to find an archived item, successful restore rate, time/steps to restore, and number of manual intervention events.
