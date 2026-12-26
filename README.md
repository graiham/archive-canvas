Archive Canvas • explicit transfer controls

Mac CLI uses the inventory Python environment from the downloader. Run archive --help after --drive PATH. The selected set stays largest-first by size and cutoff. Transfer order defaults to iCloud listing. Add --size-order to enforce largest first. Add --rolling-review for an interactive manual checkpoint after each freshly verified source. Enter continues, s stops, c suppresses later prompts. The Mac tool never edits Photos. Pausing overnight at a prompt may expire signed download links. Keep the original inventory and receipts.

Phone source pilot requires XcodeGen, Xcode, signing and an iPhone running iOS 17+. Run xcodegen generate and select your signing team in the generated project. Use disposable personal unedited videos for testing. Go in size order and Rolling deletion start off independently. Measuring original sizes can involve a full read of each selected video. Choose a physical folder and/or independent HTTPS WebDAV storage with PUT and GET and an app password. Confirm the drive actually represents separate hardware. Keep the app foregrounded. Removal is offered only after verification and explicit per-item approval, including a warning when there is only one backup. Removal affects synced devices and can be permanent. Copying the video alone does not preserve Photos library organisation. The optional stop target counts approved bytes, not actual freed capacity.

Mac tests use simulated sources. Phone build uncompiled. No unattended deletion.

## Live transfer progress

The CLI reports progress automatically at item start, approximately every 15 seconds, after verification, and on completion or interruption. Each report includes total verified GB and file count, this session's newly verified and received bytes, retained partial bytes, current item progress, effective network throughput, elapsed time and an approximate remaining transfer time. ETA uses observed throughput; indexing, retries, local verification and manual review can extend the actual finish time. An optional `--json-progress` flag emits a `PROGRESS_JSON` line alongside each report for a future GUI integration.

Already verified originals count toward the selected total without being counted as new downloads. Legacy receipts accepted with `--reuse-verified` are local-only checks; the source-matched total is shown separately. The potential recovery figure is an estimate of selected verified original sizes, not a measurement of iCloud quota. Actual iCloud deletion by the Mac CLI is always zero. Manually remove only after verifying independent backups.

Example (replace all paths and account with your own):

```bash
python -u archive_canvas.py --drive "/Volumes/Archive Drive" archive \
  --username "you@example.com" --inventory "/path/to/video-inventory.csv" \
  --target-gb 500 --exclude-last-year --size-order --reuse-verified
```

Start with `--preview` to inspect selection. Keep the date cutoff fixed with `--before YYYY-MM-DD` across restarts if the selection must not change. To view all recorded archive bytes, open the generated offline catalogue.

The browser prototype is a design simulation, not yet linked to the downloader. Tests: `python -m unittest test_progress`, `python test_order.py`, `node test_canvas_model.cjs`.

### Automatic recovery between files

If iCloud rejects a media request (`PyiCloudAPIResponseException`), or a retryable network/HTTP error occurs, the downloader reconnects, refreshes asset URLs, and resumes the active partial. Up to six retries use a 10–300 second backoff; each successfully verified file resets that budget. Largest-first mode also refreshes its cached listing after 20 minutes between items. Completed files stay out of the retry queue. Local integrity failures, missing or changed originals, drive problems and expired authentication requiring user verification still stop safely. No source files are deleted. Run `python -m unittest test_retry` for simulated iCloud API failures and resumed stream checks.

### Clear startup progress

Before transfer, existing receipt files are checked against their local SHA-256 hashes. The startup progress bar shows only the bytes and files being checked; archive totals, potential recovery and ETA are withheld until that check is complete. The subsequent transfer display shows compact total and current-item progress bars. Structured progress records include a `stage` field: `preflight` contains checking counters only, while `transfer` contains archive totals and estimates.

For unreliable remote connections, optionally add `--network-retry-hours 12` (1–24 hours). This extends recovery for transport failures, including the downloader's `PyiCloudConnectionErrorException` during reconnection, with a maximum five-minute delay between attempts. API refusals still have a limited retry budget; TLS failures, authentication prompts, identity mismatches and drive failures are not deliberately ignored. The retry window resets after a verified file.

### Fast resume (optional)

Add `--quick-resume` for everyday restarts. Eligible receipts are checked against the selected asset ID and byte count, the actual file size, and recorded modification time (if available). A changed modification time triggers a full SHA-256 check. Older receipts without a recorded modification time use ID, receipt and size only. No partial or new download skips content verification. Existing files accepted in quick mode are explicitly marked metadata-only in the progress report, and are excluded from this run's verified byte count. Same-size corruption can go undetected: run the `verify` command for a full read-back before considering source removal, and maintain independent backup copies.

On an interactive terminal the live archive progress updates one line in place. File completion, retries and errors remain in the scrolling history. Narrow windows show a compact status; expand the window for more detail. Use `--plain-progress` to keep the original multiline log, or `--json-progress` for a GUI or parser. Redirected output and JSON use normal lines without ANSI cursor controls.

### Check progress and prepare a small removal-review batch

From a second terminal, `python archive_canvas.py --drive "/Volumes/Archive Drive" status` reads local receipts and file sizes only; it does not hash media, contact iCloud, or write to the archive. Include `--inventory PATH --before YYYY-MM-DD --target-gb 500` to report progress for the same selection. Partials are never counted as complete.

`python archive_canvas.py --drive "/Volumes/Archive Drive" release-review --count 3 --before YYYY-MM-DD` rehashes the largest completed originals with a matching historical source-stream digest, excluding legacy local-only receipts. It prints the matching source filename and capture date, local path, and potential bytes to reclaim. This is not a deletion command. Manually confirm the exact current source in the personal Photos library; source edits and library organisation are not preserved by original-file export alone. Do not delete any failing or partial file. One local physical copy is at risk; two independent copies are recommended. Deletion in Photos can propagate across synced devices.

## Dropbox and Google Drive inventory pilot

The browser-only [Cloud inventory](prototypes/cloud_inventory.html) screen accepts private metadata snapshots for multiple accounts. It shows provider-reported quota where available, listed logical bytes, individual file blocks, largest/oldest-modified priorities, recency protection, folder/path search, and whole-file selection. The initial example accounts are synthetic; importing a snapshot does not connect to or change the account. No transfer or deletion from these providers has been implemented.

To create a real snapshot locally, install [rclone](https://rclone.org/install/) and configure a named remote in `rclone config` (see [Dropbox](https://rclone.org/dropbox/) and [Google Drive](https://rclone.org/drive/)). Use least-privilege/read-only access where supported; this pilot invokes only `lsjson` and `about`. It does not handle or print OAuth tokens. For example, assuming an existing remote named `dropbox`:

```bash
python cloud_inventory.py --provider Dropbox --remote dropbox \
  --output ~/Downloads/dropbox.cloud-inventory.json
```

Open the local HTML file in a browser, click **Import inventory**, and choose the JSON. The metadata remains in the browser tab; no uploads or external requests occur. Keep inventories private, especially client paths. The listing may be incomplete due to provider scope; native Google documents and unknown-size files require a separate export plan. Modified dates are not last-access dates. Duplicate provider IDs are excluded from size estimates where detected. Never equate logical file sizes with exact quota reduction; check the provider's quota before changing plans.

## Storage savings and durable restoration roadmap

The [Savings & restore prototype](prototypes/storage_plan.html) explores a cost-first onboarding funnel and unified archive catalogue. Inputs and prices are editable examples. It computes capacity-only scenarios and simulates locating/restoring archived items; no real files or subscriptions are changed. Read the [architecture and restore contract](docs/ARCHITECTURE_AND_RESTORE.md) for the provider-neutral locator, catalogue replication, project preservation and longer-term virtual namespace roadmap.

### Visual multi-cloud optimiser (V2)

[Open the interactive prototype](prototypes/optimise_v2.html). Compare storage before/after, click file blocks, add or edit simulated cloud accounts and drives, and preview animated whole-item redistribution with pricing-tier thresholds, savings goals and copy policy. The live savings slider and clickable tier thresholds continuously replan and animate whole-file moves. The default sample produces $216.12/year estimated savings with two physical archive copies. See [pricing snapshot](docs/PRICING_SNAPSHOT.md) for published US monthly rates and custom example plans. Marketplace offers are explicitly hypothetical. Files and accounts are synthetic; no accounts are authenticated and nothing is moved, deleted or downgraded. Model tests: `node test_optimise_v2.cjs`.

### Real account connection alpha

On Mac, download the connection helper bundle from the private prototype's Real inventory page, unzip, and run `bash ~/Downloads/ArchiveCanvasConnect/Connect\ Archive\ Canvas.command` (or run `python3 connect_storage.py` from the repository). Install Python 3 and rclone first. The helper opens provider OAuth locally, stores rclone configuration under `~/.archive-canvas/rclone.conf`, and writes inventory JSON to Downloads. Google uses drive.readonly, OneDrive requests read scopes, and Dropbox standard rclone consent may be broader than the helper's metadata-only operations; review it or use a local synced-folder scan. No file content is read by the scanner. The local drive scan is limited to the chosen folder and reports volume quota separately. Import a JSON or an existing iCloud video CSV into Real inventory; access heat remains unknown unless a reliable user-event signal exists. Date colours are explicitly an age proxy. No uploads, no source deletion or migration; actual V2 redistribution is still synthetic. OAuth setup needs live Mac testing.

Tests: `python -m unittest test_connect_storage test_cloud_inventory`; `node test_real_inventory.cjs`.

### Real inventory archive feasibility preview (development)
Import source and destination metadata snapshots, select eligible files on a source tab, then use **Preview destinations**. Choose two destinations (or explicitly opt into one at-risk archive copy), confirm separate devices/accounts, and calculate a copy-only preview. The planner preserves whole-file priority order and counts exact logical bytes against conservative snapshot free space; it does not claim live free space, verified copies, source quota recovery, or bill savings. Same-provider cloud accounts and overlapping local paths cannot be used as independent destinations. Different local paths alone do not prove separate hardware; confirm physical identity before any real migration. This alpha is separate from the synthetic financial simulator and cannot execute transfers or delete files.
Tests: `node test_real_archive_plan.cjs`; `node test_real_archive_ui.cjs` (mock DOM); `node test_real_inventory.cjs`; `node test_optimise_v2.cjs`.

### Manual savings estimate (development)

From the sample optimiser select **Start with my storage** and choose the manual estimate. Set the currency used on your bills (one per scenario). Choose a device or provider, select Continue, enter its reported capacity, used space and current monthly or annual bill, then Add to estimate. Enter zero only for a free location; incomplete draft entries do not affect saved estimates. Repeat for each account or drive, including multiple accounts of the same type. Review estimate closes setup, and Add storage reopens it. Each cylinder still allows direct edits, exclusion/removal, comparison of user-entered alternative tiers and extra one-time costs, and explicitly allowed capacity-only relocation what-ifs. The current cost remains the baseline. Inputs stay in memory; no scans, live prices, provider authentication, file-level claims or transfers.

To compare new storage, use **Compare optional new storage** below your owned cylinders. Choose a type and add a separate not-owned card (up to 12). Enter the costs and capacity, enable Compare this option, then select a feasible scenario in the Hypothetical reassignment menu above your cylinders. The no-relocation/no-new-storage baseline remains selected until you choose another option, and the menu retains the top modeled owned-only alternative for comparison. The new cylinder only fills when you select a hypothetical scenario; selecting does not acquire storage. Removing, disabling or making the selected option infeasible returns to the baseline. Estimated net savings, bills, upfront cost and payback update from your entries. Internally, `ManualScenario.compareRelocations(ownedRows, settings, prospectiveEntries)` accepts these alternatives created with `blankProspective(provider, id)`. Enable each explicitly and enter its capacity, monthly/annual recurring bill and additional one-time cost (including explicit zero if none). They contribute nothing to the owned baseline; each feasible single-source/single-destination scenario includes at most one new location, observed only as a proposed capacity and cost. Invalid proposals return separate validation errors. Rankings use net savings relative to the no-relocation baseline; even negative-saving comparisons are returned for transparency, and nothing is automatically selected or purchased. All costs are user-entered, not quotations; no real migration or redundancy is established. Run `node test_manual_prospective.cjs` for the model tests.

### Local desktop dashboard (development)
Download/extract the development branch ZIP, then double-click **Open Archive Canvas.command** (or run `python3 local_dashboard.py` from the extracted repository). Requires Python 3, not rclone for local discovery. This opens the synthetic demo in your default browser over loopback. Choose **Start with my storage** for a manual estimate without sign-in, or open **Connected audit** and click **Discover devices** to opt in to local discovery. Until then, no local discovery or file scan is requested. After discovery, mounted device capacities and provider sync-folder clues update automatically until you leave the page. Click **Scan files** on a device to read metadata and automatically populate the real inventory; no JSON export/import is required. A disconnected snapshot is not usable as live capacity. Scans can take time and macOS privacy restrictions may omit files; logical scanned bytes are separate from volume usage. Cloud sync-folder clues are detected without signing in; provider links only open provider websites, not Archive Canvas OAuth. The optimiser and manual estimator are separate from the connected audit; they never request local inventory APIs. The CLI archiver remains independent. This is an unsigned local development launch, not a packaged native app or a background login service.
Tests: `python -m unittest test_local_dashboard test_connect_storage test_cloud_inventory`; `node test_local_dashboard_ui.cjs`. Optional headless browser integration: `node test_local_dashboard_browser.cjs` with Playwright and installed Chromium (or CHROMIUM_PATH).

After opting into local discovery, the dashboard also detects the newest `video-inventory-*.csv` under `iCloud Archive/Inventory` on each discovered mounted volume. Choose **Use existing inventory** to open the existing video scan directly, without scanning the drive, selecting a file, or exporting/importing a JSON. The inventory is a historical video-only source listing, not a live account scan, backup receipt, verification or storage-recovery measurement. It does not prove a current iCloud session. A newer detected inventory replaces the prior detected snapshot for that drive (manual imports remain independent).

### iCloud original reconciliation (read-only)
Before enabling any future source removal, the CLI can now match a fixed largest-first batch of previously source-matched receipts against the current Personal Library video listing:
```bash
python archive_canvas.py --drive "/Volumes/Example" release-preflight --username "your-apple-account" --count 10 --before 2025-12-22
```
It rehashes the local originals, requires their historical source hash and Apple original-resource checksum, checks the exact asset ID, current original size and checksum, filename and capture date, rejects duplicates, unavailable metadata, changed or missing records, and never substitutes smaller files for a blocked selection. It performs metadata listing only, not another cloud video download. No file is deleted or written. A match is not a complete Photos asset preservation guarantee: edits, alternate resources, albums and independent backups need separate verification. The listing may be incomplete. Live Apple authentication and provider behaviour have not been tested by this development run.

### Explicit iCloud original-release CLI pilot (experimental)
Keep the normal archive process stopped. From the development checkout, run the separate `release_icloud.py` with the same Python environment and Apple session as the archive:
```bash
python release_icloud.py --drive "/Volumes/Example Archive" --username "your-apple-account" --before 2025-12-22 --count 1 --second-drive "/Volumes/Example Backup"
```
This previews one frozen, exact-ID original, rehashes both offline copies (same relative archive layout), and writes only a local historical review report. The second mounted volume must be physically independent; distinct mount identities alone do not establish independence. If using one offline disk only, omit the second-drive option and explicitly select `--allow-single-offline-copy` for any execution. To request removal, add `--execute` and type the batch-specific confirmation after reviewing the exact filename. Start with one disposable/low-value standalone video and verify the outcome before increasing to a maximum of ten per batch. Requires the pinned **icloudpd 1.36.2** (the existing inventory environment); execution refuses an ignored indexing state, edited/protected/companion assets, missing/changed/duplicate IDs, local changes, or a stale listing. It calls that version's existing `delete_photo` function only for the matched Personal Library record; never runs blanket move, auto-delete or Recently Deleted cleanup. Source removal may be permanent immediately and removes the Photos asset and its library metadata from synced devices; only original media bytes are preserved/verified by this pilot. A second backup must exist before using the safer two-copy option. The local append-only attempt/result audit prevents reissuing a prior attempted ID; unknown/refused requests stop later batches. An accepted provider call is not proof of removal or recovered quota; verify in Apple Settings. **Mock tests only, no live provider mutation tested.**
The local GUI now renders historical CLI check counts, copy count, potential bytes, accepted requests and unknown/refused counts from the fixed local audit folder. It does not issue removal requests or treat historical reports as authorisation. The hosted prototype remains unchanged. No credentials, paths from real files, or inventory content are exported.
