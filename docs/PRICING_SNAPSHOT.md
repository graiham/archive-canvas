# Pricing snapshot — 23 December 2026

US dollars, monthly billing estimates; not a live quote. Provider eligibility, tax, geography, billing cycle and bundle features may differ. The planner models storage capacity, not feature equivalence. Users can edit their current costs and custom tiers.

| Provider | US monthly capacity / price | Official source |
|---|---|---|
| iCloud+ | 5 GB free; 50 GB $0.99; 200 GB $2.99; 2 TB $9.99; 6 TB $29.99; 12 TB $59.99 | [Apple](https://support.apple.com/en-us/108047) |
| Dropbox | 2 GB free; Plus 2 TB $11.99; Professional 3 TB $19.99 (availability varies) | [Dropbox plans](https://www.dropbox.com/plans), [Dropbox investor relations](https://investors.dropbox.com/) |
| Google One | 15 GB free; 100 GB $1.99; AI Plus 2 TB $9.99; AI Pro 5 TB $19.99 | [Google One](https://one.google.com/about/plans) |
| OneDrive | 5 GB free; 100 GB $1.99; Microsoft 365 Personal 1 TB $9.99 | [Microsoft](https://www.microsoft.com/en-us/microsoft-365/onedrive/compare-onedrive-plans) |

The existing illustrative Dropbox 6 TB / $30 account is a custom example, not a published consumer plan. Annual pricing is not silently substituted for monthly billing. Provider pages are linked inside each account's plan menu.

The mock marketplace uses illustrative hardware and partner-offer prices, not quotes, confirmed partnerships or active referral links. Hypothetical discounts are excluded from recurring savings. Physical purchases are separate one-time costs; new cloud accounts use their published recurring tier in the plan. Actual files and subscriptions are never changed by this prototype.

## Hardware — Amazon US reported snapshots
Direct Amazon.com price reads were blocked; these are third-party recorded US listings, not live checkout quotes or our affiliate offers. Links in the marketplace open the exact ASIN and source. 
- WD Elements portable 4 TB: $195.00, [22 Dec 2026](https://www.eyeontheprice.com/p/B0713WPGLL).
- Samsung T7 2 TB SSD: $389.99, [22 Dec 2026](https://checkeddealsusa.com/deal/samsung-t7-portable-ssd-2tb-titan-gray-usb-3-2-gen-2-up-to-1-050mb-s-b0874xww23/).
- Synology DS225+ diskless two-bay: $364.99, [22 Dec 2026](https://www.eyeontheprice.com/p/B0FB7KQLR1).
- Seagate IronWolf 4 TB internal NAS disk: $200.17, [tracker snapshot](https://pricehistory.app/p/seagate-ironwolf-st4000vn006-4-tb-hard-drive-haOcF7zp), accessed 23 Dec 2026; listing may be stale. Confirm enclosure compatibility before purchase. 
NAS raw and usable storage are distinguished. One mirror uses the smaller of two drives; a combined pool has no disk redundancy. Neither counts as two independent backup destinations. Electricity, networking and offsite backup costs are not included. No real orders are placed.

## Metered offsite archive providers — checked 23 December 2026
Rates approximate US dollars per decimal TB per month, storage only. The UI comparison includes an illustrative restore amount, not a bill forecast. Cold storage is never considered instantly available consumer cloud data.

| Provider | Storage estimate / TB-month | Restore / retention notes |
|---|---:|---|
| [Backblaze B2](https://www.backblaze.com/cloud-storage/pricing) | $6.95 | Hot; egress free up to 3x average stored volume, then $0.01/GB; no minimum duration |
| [Wasabi Hot](https://wasabi.com/pricing/faq) | $7.99 | 1 TB monthly minimum, 90-day minimum; free egress and API within policy; base-2 billing differs |
| [AWS Glacier Deep Archive](https://aws.amazon.com/s3/pricing/) | ~$0.99 | US East; 180-day minimum; [hours to 72 hours](https://docs.aws.amazon.com/AmazonS3/latest/userguide/glacier-storage-classes.html), illustrative bulk $0.0025/GB plus $0.09/GB internet transfer before shared free allowance; temporary copies, requests, metadata and early deletion extra |
| [Cloudflare R2 Infrequent](https://developers.cloudflare.com/r2/pricing/) | $10 | 30-day minimum, $0.01/GB retrieval, free internet egress, request costs extra |

The automated plan includes steady-state storage charges only. It models a chosen archive provider plus one independent physical copy. No cloud provider is connected; no requests, charges or actual migrations occur. Provider-specific units, account eligibility, operational fees, retention, restore frequency and taxes must be verified before any migration.

## Complete NAS configuration
DS225+ enclosure: $364.99 (Amazon tracker, as above). The [Synology product page](https://www.synology.com/en-us/products/DS225%2B) lists the following compatible models; B&H US snapshots: [HAT3300-4T 4 TB](https://www.bhphotovideo.com/c/product/1768890-REG/synology_hat3300_4t_4tb_hat3300_plus_series.html) $259.99, [HAT3320-8T 8 TB](https://www.bhphotovideo.com/c/accessories/3.5-Hard-Drives-for-the-Synology-DS225/803531121-USE-105507) $419.99, [HAT3310-12T 12 TB](https://www.bhphotovideo.com/c/product/1804698-REG/synology_hat3310_12t_3_5_sata_hdd_hat3310.html) $569.99. 8/12 TB stock varies; 12 TB was listed out of stock. Default recommended build: enclosure plus 2 x 4 TB in RAID 1, $884.97 before shipping/tax (4 TB usable). Changes recalculate from the initial drive ownership baseline, rather than accumulating simulated purchases. Generic NAS compatibility is not established; check model lists.
