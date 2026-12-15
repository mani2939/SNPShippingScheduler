# SNP Dispatch

Customer booking site and username-and-password-protected admin portal, prepared for Vercel and `snpdispatch.com`.

- Monday to Friday, with three places each day.
- Standard customer bookings require at least two calendar days' notice in the configured dispatch timezone. Urgent dates need admin approval.
- Exactly three places per day. Verified customers select only an available date; capacity counts are private and the server assigns an internal slot automatically. No appointment times.
- Customer name and email, on-page confirmation and a booking reference.
- PostgreSQL transactions and a unique index prevent overbooking, including simultaneous requests.
- Email confirmations through Resend; business WhatsApp alerts through Twilio.
- Admin: upcoming/recent bookings, cancellation, mark dispatched, close/reopen slots, notification status/retry, timezone and booking horizon.

## Current state

The code builds and can run locally. The owner has configured Neon and Resend in Vercel; production connectivity and deployment have not been verified from this workspace. Without a database the account screens remain visible, but accounts and bookings are unavailable. The admin portal always requires authentication and never exposes a public preview. No real email or WhatsApp messages have been sent.

Default operational choices: Europe/London timezone, 42-day booking window, and a fixed two-calendar-day notice period for standard bookings. Admin can change timezone and booking horizon. Admin slot controls still show tomorrow's dispatch day. Cancellation releases the slot but does not email the customer; the confirmation prompt tells the administrator to contact them directly.

## Run locally

Requires Node.js 22+ and npm.

```sh
npm ci
cp .env.example .env.local
npm run dev
```

Open `http://127.0.0.1:3000`, or `/admin` for the admin view. Leave SNP_DATABASE_URL empty to preview the account screens only. To enable bookings, supply a PostgreSQL connection and run `npm run db:setup`.

## Connect services and deploy

1. Sign in to your Vercel account. Create a project for this folder (CLI or a Git repository import), framework **Next.js**.
2. Add a PostgreSQL database, such as Neon from Vercel Marketplace. Copy its pooled connection string to **SNP_DATABASE_URL**, with TLS enabled. Vercel automatically runs the versioned database migrations before building the app. No local database setup is needed for deployment. For local development, add the URL to `.env.local` and run `npm run db:migrate`.
3. Run `node scripts/admin-secret.mjs` locally. Save the generated admin password in your password manager. Set **ADMIN_USERNAME** (for example `admin`), **ADMIN_PASSWORD_HASH** and **SESSION_SECRET** in Vercel environment variables; do not commit these values or send them in chat. The `/admin` session expires after eight hours.
4. Set **APP_URL** to `https://snpdispatch.com` in Production. Use the exact preview origin for a separately configured Preview environment. Keep Preview and Production databases separate.
5. Configure Resend and Twilio using the instructions below. Add their values from `.env.example` to Vercel's environment variables, then redeploy.
6. Deploy with `npx vercel --prod` from this folder, or use Vercel's Git integration. Sign in if prompted. The lockfile fixes tested dependency versions; `vercel.json` runs `npm run vercel-build`, which applies migrations before the Next.js build.
7. In Vercel → Project → Settings → Domains, add `snpdispatch.com`. At your domain's DNS provider, apply the **exact records Vercel shows**. Add `www.snpdispatch.com` only if you want that alias. Preserve unrelated MX/TXT/email records. Wait for Vercel to verify DNS and issue HTTPS.
8. Make one real booking with an email you control. Verify that it appears in admin, that the slot is unavailable to a second customer, and that email and WhatsApp arrive. Cancel this test booking afterward if it is not an actual shipment.

Official references: [Vercel deployments](https://vercel.com/docs/cli/deploy), [Vercel domains](https://vercel.com/docs/projects/domains), [Next.js on Vercel](https://vercel.com/docs/frameworks/full-stack/nextjs).

## Email: Resend

Verify a sending domain in Resend by adding its required DNS records. Create an API key and set **RESEND_API_KEY**. Set **EMAIL_FROM** to a sender on that verified domain, e.g. `SNP Dispatch <dispatch@snpdispatch.com>`.

The email includes the customer name, dispatch date, timezone and reference, without exposing internal slot numbers. Resend receives an idempotency key tied to the booking. “Sent” in admin means the provider accepted the email; it is not a guarantee of inbox delivery. Check the provider's dashboard for bounces/delivery results.

Reference: [Resend Send Email API](https://resend.com/docs/api-reference/emails/send-email).

## WhatsApp: Twilio

Recipient: **+44 7721 352176**, supplied by the owner. Set **BUSINESS_WHATSAPP_TO** to `whatsapp:+447721352176`. This recipient number is not automatically the API sender. You also need a Twilio-approved WhatsApp sender, normally a separate number, plus the account SID, auth token and an approved message template. Confirm the recipient has opted in to receive these business alerts. A Twilio sandbox is for development, not production.

Create a WhatsApp text template such as:

> New SNP dispatch request: {{1}} has booked dispatch on {{2}}, {{3}}. Reference: {{4}}.

Submit the template for WhatsApp approval. Set **TWILIO_CONTENT_SID** to its Content SID. Variables map to customer name, full dispatch date, slot label and booking reference. Set **TWILIO_WHATSAPP_FROM** to the approved sender with the `whatsapp:` prefix.

Reference: [Twilio WhatsApp notification templates](https://www.twilio.com/docs/whatsapp/tutorial/send-whatsapp-notification-messages-templates).

## Reliability and administration

The booking and two notification jobs commit together before the sending services are called. Missing services and explicit provider rejection are visible in admin. Use **Retry alerts** for pending/failed notifications after fixing the service. Unknown outcomes and interrupted sends are not retried automatically, because the provider may already have accepted the message. Check the provider console before deciding whether to resend manually. There is no automatic background retry scheduler in this version.

Admin mutations require a signed, HttpOnly, SameSite cookie plus an origin check. Login and booking endpoints have database-backed rate limits. Credentials remain server-side. Availability never returns customer records. The bookings table retains records until you remove them; choose an operational retention policy before launch.

## Validation

```sh
npm test
npm run build
```

Tests cover allowed dates, UK daylight saving/date boundaries, booking validation, fixed capacity, PostgreSQL unique constraints, releasing cancelled slots, duplicate request IDs, and transaction rollback. Provider deliveries and custom-domain deployment require connected accounts and must be checked after configuration.

## Customer accounts and private capacity

- `/` is the customer entry point. Signed-out visitors go to `/account` to sign in or register; signed-in, verified customers see the booking calendar.
- Registration collects name, email and a password of 12–128 characters. A Resend email asks the customer to verify their email and confirm the password they chose. Access is automatically approved after verification; no manual admin approval is required.
- Forgot-password and resend-verification links are on the sign-in page. Reset links expire after 30 minutes; verification links expire after 24 hours. Tokens are hashed in the database and usable once. Resetting a password invalidates all customer sessions. Sessions use secure, HttpOnly cookies and expire after seven days.
- Bookings use the authenticated customer's saved name/email, ignoring any name/email supplied by the browser. Guest and unverified bookings are rejected by the server. Existing bookings remain intact; new bookings include a customer ID.
- Customers see only date availability (Available/Unavailable), never capacity counts or internal slot IDs. The backend still enforces three dispatch reservations per eligible day. Admin capacity controls remain private.
- Admin login remains separate at `/admin`, using `ADMIN_USERNAME`, `ADMIN_PASSWORD_HASH` and `SESSION_SECRET`. Registering a customer never grants admin access.

### Deploy this account update

1. Upload the complete updated source, including the `lib` folder and the new account pages. Keep `lib/` out of `.gitignore`.
2. Include `vercel.json`, `scripts/` and `migrations/` in the upload. The Vercel build automatically creates customer, session and email-token tables and adds nullable `customer_id` to bookings without deleting existing records.
3. In Vercel Production, configure `SNP_DATABASE_URL`, `APP_URL=https://snpdispatch.com`, `RESEND_API_KEY`, `EMAIL_FROM` (using a Resend-verified domain), and the existing admin variables. APP_URL must be the public HTTPS address where customers can open email links. Do not use the localhost preview address for production emails.
4. Redeploy. Register using an email you own, verify it, sign in and book. Then test forgot-password, confirm that the old password stops working and old sessions are signed out. These live email checks require your configured services; they have not been run against your production account here.

The local account forms render without credentials, but submitting them requires the configured database and email service. There is no public booking or admin demo bypass.

## Automatic Neon migrations

Vercel runs `npm run vercel-build`: `npm run db:migrate` followed by `npm run build`. It uses **SNP_DATABASE_URL** from the deployment's environment. Ensure that variable is enabled for Production, and separately for Preview if using preview deployments. Use a separate Neon branch/database for Preview. The database role must be allowed to create/alter tables and indexes.

The first migration adopts existing installations and preserves bookings and settings. Applied filenames and SHA-256 checksums are stored in `snp_schema_migrations`. Redeploying skips completed migrations. A transaction advisory lock serializes overlapping migration runs, including on pooled connections. All pending changes commit together; errors roll back the transaction and stop deployment. A missing database URL also stops deployment.

For future database changes, add a new numbered SQL file such as `migrations/0002_add_column.sql`. Never edit an applied migration. Keep migrations compatible with the currently deployed app, because schema changes commit before the new app finishes building. Use transactional SQL; do not include `BEGIN`, `COMMIT`, or `CREATE INDEX CONCURRENTLY` in migration files. `lib/schema.sql` is the initial schema reference used by application tests; editing it alone does not deploy a database change.

Manual execution remains available with `npm run db:migrate` (`npm run db:setup` is an alias). Successful Vercel logs show `Database ready: N migration(s) applied.` No connection strings are printed. Tests cover fresh installation, adoption of existing bookings, repeat deployments, checksum mismatch, rollback and missing configuration. Live Neon execution still needs a deployment in your connected Vercel project.

### PostgreSQL SSL mode

Use `sslmode=verify-full` in `SNP_DATABASE_URL` to explicitly verify the server certificate and hostname. Both the app and migration runner normalize the legacy `prefer`, `require`, and `verify-ca` URL modes to `verify-full`, preserving pg 8’s existing verification behavior and avoiding its SSL-mode warning. Other connection parameters remain unchanged.

## Customer booking history

Signed-in customers can select **My bookings** or scroll to **Your dispatch history** below the calendar. The view highlights their latest booking and lists dispatch dates, references, booking timestamps, timezone and confirmed/dispatched/cancelled status, newest bookings first, 20 per page. It refreshes after booking and includes a manual Refresh control for admin status changes. Capacity and slot IDs remain private.

The history endpoint derives ownership from the verified customer session and returns only that account's records with private/no-store caching. Legacy bookings without a customer ID remain admin-only; they are not claimed by matching an unverified, historically entered email. Migration `0002_customer_history.sql` adds the history lookup index automatically during Vercel deployment.

## Booking workflow and Royal Mail tracking

Customers can have one active booking at a time. **Confirmed**, **Being Packed**, and **Shipped** are active; **Completed** and **Cancelled** permit a new booking. New requests default to Confirmed. The customer page displays the existing request instead of the booking form while it is active. The booking API locks the customer row inside its transaction before checking for an active request, preserving retries of the same request ID. A database trigger also guards against new duplicate active requests.

Admin can save tracking separately without changing status and mark a request Being Packed. Selecting **Shipped → Completed** saves tracking, records the shipping timestamp, and completes the request in one database update. **Completed** is also present in the status dropdown; closing a request directly requires tracking. Admin can cancel an active request. Completed and Cancelled requests cannot be reopened through the admin API. Tracking can be corrected on any non-cancelled request, including completed ones. The admin Bookings sidebar groups records into Confirmed, In progress (Being Packed or Shipped), and Completed. View all bookings includes cancelled records.

Customers see their status, Royal Mail reference and tracking link in My bookings. Refresh history for updated status. These are admin-managed fulfilment statuses; live carrier status is not fetched, and status changes do not send an additional email. Shipping records the dispatch timestamp; tracking corrections preserve it.

### Database migration

`0004_booking_workflow.sql` runs automatically during the Vercel build using **SNP_DATABASE_URL**. It converts Dispatched to Shipped, expands the allowed statuses, and installs the active-booking guard. Existing duplicate active requests are preserved for the admin to resolve: no new requests are permitted until all active requests for that customer are completed or cancelled. Legacy bookings without a customer ID remain admin-only and cannot be attributed to an account safely by email alone.

Deploy the entire source folder, including `migrations/`, `scripts/`, `lib/`, and `vercel.json`. Database changes have not been run against production from this workspace.

## Registration confirmation and brand theme

Successful registration now replaces the entire form and tabs with a Check your inbox confirmation, sign-in link and option to request another email. Password reset and verification email requests use the same confirmation pattern. Errors leave the form available for correction. Account existence remains private and no delivery guarantee is displayed.

The customer and admin portal use Shapes and Pieces styling: Playfair Display headings, Poppins body text, black buttons, warm white surfaces, and a pink/gold accent. Google Fonts are requested by the browser with system fallbacks, so the build does not depend on downloading fonts. This update requires no additional database migration.

## Urgent dispatch requests

Verified customers can submit an urgent request with a reason and optional preferred date. It stays pending without reserving a slot; while pending, that customer cannot make a regular booking or another urgent request. Admins review requests in **Urgent Requests**, assign a date from today through the next 90 days, and approve or reject them. Approval uses an available regular place first; if all three regular places are booked or closed, it adds a dedicated urgent extra place for that request, creates a Confirmed booking, and sends the normal customer email and business WhatsApp alert. Exceptional dates outside Monday–Friday are allowed only through admin approval. Rejection sends the customer an email and releases the customer to book again. Failed rejection emails can be retried in the admin tab; unknown provider outcomes require checking Resend before retrying. The customer page also shows a pending request and the latest rejected request.

Migration `0005_urgent_requests.sql` runs automatically via `npm run vercel-build` against `SNP_DATABASE_URL` on the next deployment. It creates the urgent queue and safeguards the one-active-request rule at database level. Deploy the entire source folder, including this migration. Production email and WhatsApp delivery still require their configured Vercel environment variables and a live end-to-end check.

## Admin customer directory

The protected **Customers** tab lists registered customer names and email addresses, sign-up dates, verification status, and booking totals. Admins can search by name or email and filter verified or unverified accounts. Each row has a Delete action with typed confirmation; deleting an account also removes its sessions, tokens, urgent requests, bookings (including matching legacy records), tracking, and notification records. Any pending GDPR erasure request is marked completed anonymously, and a deletion confirmation email is attempted. This action cannot be undone. The response only selects directory fields and booking totals; password hashes and session tokens are not returned. This uses the existing database schema and needs no new migration.

## Cookie choices and privacy review

The site-wide cookie notice offers equal Accept and Decline controls. The choice is kept in browser local storage for up to 180 days and can be changed with the persistent Cookie settings button. The essential `snp_customer` and `snp_admin` session cookies remain available after either choice. Google Fonts are no longer loaded automatically; they are requested only after Accept. The `/cookies` page explains the current storage and third-party font request. No analytics or advertising cookies are added by this application.

A cookie banner alone does not establish full UK GDPR compliance. Before production launch, the business should verify the live domain's actual cookies and third-party services, publish a complete privacy notice with its legal identity and lawful bases, set account and booking retention/deletion periods, and document how it handles access and erasure requests. Current application bookings and customer accounts do not have an automatic deletion schedule.

## Right-to-erasure requests

The customer sign-in screen links to the ICO's right-to-erasure guidance and to `/privacy/erasure`. Verified signed-in customers can submit a request for their own account; customers who cannot sign in can contact `support@shapesandpieces.com`. A pending request is shown on the customer page and pauses new bookings. The admin **GDPR Requests** tab shows pending requests and record counts. After reviewing any legal retention obligations, an admin must type `DELETE` and confirm before the application removes that customer's account, sessions, tokens, urgent requests, linked and same-email legacy bookings, tracking values, and notification records in one database transaction. The completed request retains only an anonymous request ID and timestamps. The app then attempts a confirmation email and reports a failure to the admin.

Migration `0006_gdpr_erasure.sql` is applied automatically by Vercel's `vercel-build` through `SNP_DATABASE_URL`. This action removes data from the active application database. It cannot erase copies already held by Resend, Twilio, Royal Mail, Vercel/Neon backups, or other external systems. The business must review those services and any lawful retention exception, and respond to the individual appropriately. Admins should not click Delete until that review is complete.

### Manual customer orders

Customers have a left workspace menu for dispatch booking, booking history and order history. Admins can add a historical order under **Orders**, or open **Orders** from a customer row. Enter the order date and the final total including shipping; standard shipping is fixed at £4 and the subtotal is calculated from that total. No payment or fulfilment status is inferred. Customers can read only their own orders, with 20 per page. Account erasure also removes its order history.

Run `npm run db:migrate` against the target database before starting this version. Migration `0007_customer_orders.sql` adds the order table; the Vercel build command already runs migrations.

### Product and packaging photos

In Admin → Orders → View order, upload JPEG, PNG or WebP photos of the final product and packaging (up to 3 MB each, 12 per order). Customers can see their order’s gallery and open full-size images. Uploads require an admin session and same-origin requests; image reads require the owning customer or an admin session. New photos are uploaded to the connected **Vercel Blob** store; Postgres holds only photo metadata and the Blob pathname. Image bytes are streamed from Blob through the existing authenticated order-photo endpoint. The browser never receives the storage token or a direct Blob URL. Both the gallery and image endpoint deny access once the original upload is 30 days old, even if scheduled cleanup is delayed. The customer gallery displays the 30-day retention policy.

#### Blob configuration and retention

- Connect the existing Blob store to **snp-shipping-scheduler** in Vercel Storage → Connect Project. Enable its `BLOB_READ_WRITE_TOKEN` for Production (or `BLOB_STORE_ID` with Vercel OIDC). Keep credentials server-side. Use a separate Preview store where possible.
- Use a **private** store for customer photos. `BLOB_ACCESS` defaults to `private`; if the existing store is public, set `BLOB_ACCESS=public` to match it. Public stores cannot enforce customer authentication on direct storage URLs; do not share them. The app itself always serves photos through the protected route.
- Set a strong, random **CRON_SECRET** in Production. Vercel sends `Authorization: Bearer <CRON_SECRET>` to `/api/cron/photo-retention`. Missing or wrong secrets return 401. The configured job runs daily at 03:00 UTC and is compatible with Hobby plans. On Pro, increase the cron frequency if a shorter physical deletion delay is required.
- Photo visibility expires exactly 30 days after upload. Physical deletion runs at the next scheduled cleanup (normally within 24 hours), or sooner when deleting a customer account. Scheduler or storage outages can delay physical deletion; failures return 503 and remain queued for retry. This is a 30-day **availability** limit, not a guarantee of exact-to-the-second physical erasure or removal from provider backups.
- Migration `0010_photo_blob_retention.sql` is applied by the normal Vercel build. Existing database photos migrate to Blob on first view and in bounded batches of 50 during each maintenance run, retaining their original `created_at`. Expired legacy bytes are deleted instead of migrated. Migration clears database image bytes only after a successful Blob upload. New uploads never fall back to database image storage.
- A durable database outbox registers each upload before contacting Blob. Failed uploads, failed database commits and account/order cascades are cleaned up safely without losing retry information. Unfinished uploads receive a one-hour grace period; successful photos are protected from outbox cleanup. Object paths contain random IDs, not customer names or emails.
- To run an initial backfill or retry maintenance, invoke the cron route with its Bearer secret from a trusted server. Repeat until `migrated` is below 50. Never include the secret in a URL or client code. After deployment, verify an admin upload, owning-customer view, denial for another account, and a successful cron invocation against the connected store.

### Automatic compression before upload

Admin photos are compressed locally in a Web Worker using the Squoosh-derived `@jsquash/webp` codec. The upload control accepts JPEG, PNG and WebP originals up to 25 MB and 48 megapixels. It resizes to a maximum 1600-pixel long edge, encodes WebP with method 6, and progressively lowers quality and resolution when needed to keep uploads at or below 200 KiB each. Already smaller originals are preserved if re-encoding would enlarge them. Images are processed one at a time; originals are never sent to a compression service. The UI reports original/final size and links to squoosh.app for manual tuning. Codec WASM and license notices are included in `public/codecs/`; no API key is needed. Existing photos are unchanged.

### Order item count

New orders require **Total Items Count**, a whole number from 1 to 999999. It appears in customer and admin order lists and summaries, plus the customer dashboard’s recent orders. Migration `0009_order_item_count.sql` adds the field; existing orders display “Not recorded” because their historical counts are unknown.

The authenticated maintenance endpoint also accepts `?verify=1` for a live Blob upload/read/delete check using a temporary synthetic PNG. It uses the same server adapter as customer photos, returns `storageVerified: true` only after a successful round trip and deletion, and queues recovery if cleanup fails. It does not create a customer order or image record.

### Urgent approvals on full dates

Admin → Urgent requests → Approve & confirm can approve a full date. The service first uses an available regular place; otherwise it assigns a distinct `urgent-N` place for that date, protected by the shared date transaction lock and existing unique slot index. Extra places are restricted to urgent bookings by a database constraint and are never added to the public calendar or global settings. Normal booking dates, closed places, capacity and one-active-booking-per-customer rules remain enforced. Admin booking rows and business notifications label overflow places as **Urgent extra place N**. Migration `0011_urgent_overflow_slots.sql` runs automatically during the Vercel build; it preserves existing bookings and settings.

## Order Inventory admin workspace

At `/admin`, choose **Dispatch** or **Order Inventory** before signing in with the existing admin credentials. Order Inventory is also available at `/admin/order-inventory` for signed-in admins.

- **Dashboard:** all-time sales, COGS, VAT and net profit; an annual sales/COGS chart; a twelve-month reconciliation table.
- **Orders:** create and edit multi-item orders, link registered customers using autocomplete or enter a manual customer name, update payment/delivery statuses, and search/filter by order number, customer, year, month and delivery status. Lists use twenty-order pages.
- **Analytics:** filtered financial metrics, average order value, margin, units, customer rankings and paid/unpaid order counts. The annual trend chart uses the full selected year.

All monetary inputs are GBP. Cost and selling prices are **per unit**. **VAT is optional per order and off by default.** When enabled, selling prices include VAT and VAT is **calculated automatically at 20%** from each quantity-adjusted VAT-inclusive row total (row sales ÷ 6), rounded to the nearest penny. The VAT field is read-only; submitted manual VAT values are ignored. With VAT off, the server stores zero VAT. Existing saved orders retain their recorded figures until edited and saved; saving recalculates VAT using the automatic rule.

`Sales = Σ(unit selling price × quantity)`; `COGS = Σ(unit cost × quantity)`; `Net profit = Sales − VAT − COGS`. Net profit is before overheads, payment fees, shipping costs and other expenses. Recorded paid and unpaid orders both contribute to sales; the metrics do not represent cash received. Cancelled orders remain visible but are excluded from financial totals and units.

The workspace uses separate `inventory_orders` and `inventory_order_items` tables and does not create dispatch reservations or customer-facing dispatch order records. Migration 0017 installs these tables. Financial calculations use integer pence and are recomputed by the server. Creation retries are idempotent and edits check a version to prevent overwriting another admin's changes. API requests require the existing admin session; writes also require a matching Origin and have a streamed 128 KiB body limit for up to 100 item rows. Other JSON endpoints keep their existing 4 KiB default.

Deleting a linked customer through the existing account-erasure/admin-deletion workflows anonymises that customer's inventory order names and removes the account link while retaining financial figures. Manually named orders are not linked to customer accounts and can be edited separately.

### Separate business accounts

Order Inventory has a **Business account** selector for **SNP** and **Elina Luxe Ltd.**. The selected business is shown above all views and in the order editor, and is remembered in this browser and the page URL. Switching clears the previous business's displayed records and filters. Unsaved order forms require confirmation before switching; switching is disabled while a save is running.

Migration 0018 assigns all existing inventory orders to SNP without changing their order numbers or amounts. Elina starts empty. Each business has an independent order-number counter (`SNP#…` / `EL#…`). Order creation, retries, edits, item reads, summaries, monthly reports, customer rankings, available report years are scoped by a validated account ID in the backend. Requests with no valid account are rejected, and an order ID from the other account cannot be read, edited or moved.

Customer contacts are shared between Dispatch, SNP inventory and Elina inventory. Autocomplete searches the shared customer list in either business; previously entered manual names remain limited to that business. The **Create new customer** action in Dispatch and inventory order entry saves a shared contact (name, unique email, optional TikTok ID) and selects it immediately. Email duplicates are rejected without changing the existing customer. Admin-created contacts are unverified with a random inaccessible password; customers can use the existing Forgot password flow to set their own password and prove email ownership. Creating a contact does not send an email or create a booking. Migration 0019 permits both businesses to link shared contacts without changing orders or financial totals.

Both companies are managed using the existing admin login; business accounting records remain separate within the application, using the same database.

### Admin dispatch override

Dispatch overview has **Book dispatch** to reserve a dispatch for any customer, including an unverified admin-created contact. The authenticated `/api/admin/bookings` endpoint bypasses customer scheduling restrictions: any valid date (including past dates, today, weekends and beyond the public horizon), full/closed dates, existing active bookings, pending urgent requests and pending erasure requests. It does not cancel or change any of those records. Requests require admin authentication, matching Origin, a bounded body and a valid existing customer/date. Creation retries use a request UUID and reject changed/cancelled requests.

Migration 0020 adds an `admin_override` flag, permits weekend admin bookings and private `admin-N` overflow places, and exempts only flagged bookings from the database active-booking guard. Normal customer rules and three public places per weekday remain enforced. The service shares customer/date locks with normal bookings and urgent approvals, uses an available regular place first, then allocates a unique admin-only extra place without reopening closed places. Admin overrides are not urgent requests and do not imply the urgent surcharge. These bookings are deliberately silent: no email/WhatsApp notification is sent or queued. They appear in the normal booking views, labelled **Admin booking**; historical dates appear under Delayed Bookings.

### Inventory PDF invoices and shipping

Every Order Inventory order has **Download invoice** in the Orders table and saved-order editor. Invoices download directly as a PDF; nothing is emailed. The invoice uses the supplied Shapes and Pieces logo cropped directly from the original screenshot, forest-green/cream styling, the selected business name and its own order reference, customer name and (when linked) current email/default address. It lists every item with description, quantity, unit selling price and line total, followed by **Shipping £4.00**. Cost prices, COGS, margins and profit are excluded through an explicit customer-facing document model. Long orders paginate with repeated table headers. Downloading from an open editor uses the saved order, as labelled beside the button. Cancelled orders produce a clearly marked cancelled document.

Migration 0021 adds £4 shipping to **existing and new inventory orders**, as requested. Recorded sales and reports include shipping; item counts and item costs remain unchanged. When VAT applies, shipping is VAT-inclusive at the existing 20% rate (67p VAT); VAT is zero for shipping when switched off. Existing order versions advance so stale open editors cannot overwrite the backfill. Shipping is applied exactly once; edits recalculate item totals plus the fixed shipping charge. Dispatch's separate historic orders are unchanged. API invoice reads require the existing admin session and a validated business account, return private/no-store attachments, and reject an order ID from the other account.

The generated PDF uses DejaVu Sans, distributed under the licence in `assets/invoice/FONT-LICENSE.txt`. Font and original-logo assets are included explicitly in the invoice route's deployment tracing.

### Dispatch Orders now uses inventory records

Admin Dispatch → **Orders** replaces the old order-entry/photo-history controls with the same account-scoped inventory records used in Order Inventory. It includes SNP/Elina switching, customer/name/order-number filtering, year/month/status filters, twenty-row pagination, item details, tracking controls and PDF invoices. Orders are created/edited through Order Inventory; no copies or synchronisation jobs are involved. Customer-detail/table **Orders** buttons apply an exact customer-ID filter. Historic `customer_orders` data and existing customer-facing history/photos are preserved, but the retired `order_create` admin action is no longer available.

Migration 0022 adds Royal Mail tracking and a first-dispatched timestamp to inventory orders. Saving a valid tracking number automatically sets **Dispatched** (the existing `in_transit` database state); corrected tracking does not downgrade Delivered orders. Cancelled orders reject new tracking. Tracking updates and full order edits both validate/normalise tracking, remain scoped to the selected business, and use row locks/version checks to prevent overwriting concurrent changes. Tracking updates do not change item or accounting figures, affect dispatch reservations, send notifications, or call a Royal Mail API. The link opens Royal Mail's own tracking page. The full editor can add tracking while saving the order; row-level **Add/Update tracking** controls are available in both admin workspaces.

### Customer inventory order history

Customer **Order history** and the dashboard's recent purchases now read the same saved inventory orders as both admin workspaces. The table includes the account-prefixed order ID, date, total including £4 shipping, delivery status, Royal Mail tracking link and PDF invoice download. Customers see their own linked purchases from either business; no customer/business IDs supplied by a browser can expand that ownership scope. Lists use twenty-row pages, and the API selects only customer-facing columns, excluding costs, profit, internal request hashes and customer IDs.

`GET /api/customer/orders/[orderId]/invoice` authenticates a verified customer session and checks the exact order/customer relationship inside a read-only repeatable-read transaction before preparing the existing whitelisted invoice model. It derives the business from the owned record and responds with a private/no-store PDF attachment. Unowned, unlinked, invalid or missing orders return the same 404. Invoice generation and history viewing send no emails or other notifications. Invoice assets are included in the customer route's deployment tracing.

Earlier `customer_orders` history/photos are preserved and accessible through **View earlier order history** when present, using the existing ownership-protected API with `source=legacy`. Manually typed inventory customer names with no account link are deliberately not matched by name or email. An admin must select the actual customer account in the inventory editor to make those orders available to that customer; the editor explains this alongside the customer picker.

## Accounting workspace

Choose **Accounting** at admin login or in the workspace dropdown. `/admin/accounting` uses the existing admin session. Its business switcher uses the same stable `snp` / `elina` identifiers as the other workspaces, displayed as **Shapes and Pieces** and **Elina Luxe Ltd.**. Existing order numbering (`SNP#…` / `EL#…`) is preserved. All bank accounts, entries, imports and reports are scoped by business in the service and composite database foreign keys.

Accounting is deliberately **independent of Order Inventory**: nothing is synchronised from inventory orders. Dashboard KPI cards use the chosen date range; the monthly chart/table show the full selected end-date year. Bank cards on Dashboard and Accounts link to each bank's paginated transactions. Balance Sheet compares balances at the selected end date, preceding month end and prior year end, with a zero reconciliation check and ratios that show a dash for zero denominators.

Add GBP bank accounts (Tide, Monzo or any named institution) with an opening date/balance and optional label/last-four reference. Opening bank balances post against opening equity. Accounts also supports manual money-in/out entries, paired internal transfers, bank-detail renaming, balanced journal adjustments and corrections by voiding (retains the original record and reason). Transactions cannot predate a bank's opening date. Other opening assets/liabilities, depreciation or accrual adjustments can be entered with balanced journals. Sales, COGS and operating expenses affect P&L; asset purchases, loans, owner funding/drawings and transfers are posted separately. Standard 20% VAT is optional for eligible transaction categories, calculated from the VAT-inclusive amount; VAT receipts/payments use the VAT control account. This is recorded-entry bookkeeping: bank purchases are not automatically converted to COGS and unentered accruals/adjustments cannot appear in reports.

CSV uploads accept up to 500 GBP transaction rows / 1 MB with quoted fields, UK or ISO dates, a signed Amount or separate Money in/Money out columns. Column mapping and a row preview are required; categories must be selected by the admin and match the cash direction. Optional transaction IDs support duplicate detection; without IDs, matching date/description/amount/direction and occurrence distinguish identical entries within a file. Re-importing the same statement skips duplicates. Different overlapping file subsets without stable IDs and overlaps with manually entered transactions require review; the module does not guess that different-looking records represent the same purchase. Imports validate the complete batch before bulk inserts and commit atomically. Voided entries are retained (including their import fingerprint), excluded from reports, and corrected by posting a replacement rather than deleting history.

Migration 0023 creates independent bank, journal and signed debit/credit line tables. Deferred database triggers require every journal to have at least two non-zero lines with debits equal to credits. Customer/account IDs from one business cannot be attached to the other business's ledger. API writes require admin authentication, matching Origin, body limits and rate limits; reads are private/no-store and use a repeatable-read snapshot. No bank connection credentials are collected, no funds are moved and no messages/notifications are sent.

## Mandatory regression checks before deployment

Use Node 24 and `npm ci`, then `npm run check`. Vercel's configured build command
runs `npm run vercel-build`, which performs these steps in order:

1. Database-backed regression tests in isolated PGlite databases, with enforced
   minimum coverage of **95% lines, 85% branches and 95% functions** for imported
   `lib/` business logic.
2. The production Next.js build, including TypeScript checking.
3. HTTP integration tests against that build on an ephemeral localhost port.
4. Only after all checks pass: the deployment's database migrations.

Any nonzero exit stops the chain. Tests explicitly simulate failures in each
stage to verify subsequent stages, especially database migrations, never run.
GitHub Actions runs the same `npm run check` for pull requests and Main pushes.
The Vercel gate runs independently, so it does not rely on a race between Actions
and Vercel. Keep Vercel's build command set to `npm run vercel-build`; overriding
that command would bypass the gate. A failed deployment leaves the prior
production release active.

| Area | Automated regression coverage |
| --- | --- |
| Dispatch | Weekday slots, lead time, UK clock changes, capacity, retries, admin overrides, urgent approvals, cancellations, weekly and delayed grouping |
| Customers | Passwords, verification and admin verification, reset/session expiry, addresses/defaults, profile edits, ownership and pagination |
| Order Inventory | Shared customers, business isolation, VAT, shipping, tracking, totals, concurrent edits, invoices and customer history |
| Accounting | Bank balances/renaming, business isolation, double-entry balancing, VAT, CSV mapping/deduplication, transfers, corrections and P&L/balance-sheet reconciliation |
| Privacy/media | Customer erasure, anonymous financial retention, photo ownership, Blob failures, 30-day retention and cleanup retries |
| Security/HTTP | Admin session revocation, input size/JSON validation, all current protected API read/write routes, origin checks, workspace redirects, public pages and CSP nonces |
| Deployment | Migrations, preservation of existing data, rollback on migration failure and fail-closed release sequencing |

The HTTP suite discovers API route files so newly added exported handlers are
also checked for access/origin controls. It uses fixture credentials and a
non-routable local database endpoint; it cannot access production data. It does
not submit a real order or send email, WhatsApp or Blob requests. Provider tests
use local fakes. The coverage percentages measure loaded business-logic modules,
not React UI interactions or live provider availability; HTTP checks supplement
that coverage for the real compiled routing/authentication layer.

Useful commands: `npm test` for fast regression feedback, `npm run test:coverage`
for the enforced coverage report, and `npm run test:http` after `npm run build`.

### Admin customer contacts

In Order Inventory, Create new customer accepts a name and either an email address,
a phone number, or both. UK national numbers are stored in +44 format; international
numbers require a country code. Duplicate email addresses or normalized phone numbers
are rejected without changing or merging existing customers. Search the customer picker
by name, email or phone. The same customer record is available to both inventory accounts.
No email or SMS is sent when creating the contact or inventory order.

Phone-only contacts can have inventory orders but do not gain phone/SMS login. Existing
customer sign-in, password reset, email verification and Dispatch still require email.
Admin customer details display the phone number; phone-only contact deletion remains
supported. Migration 0024 preserves existing email accounts and enforces contact presence
and phone uniqueness. Regression tests cover validation, duplicate formats, both-business
order linking, access controls, deletion and migration compatibility.

### Christmas dispatch closure 2026/27

Dispatch dates from 21 December 2026 through 3 January 2027 inclusive are closed.
The calendar skips them, and server validation blocks standard bookings, urgent
preferred dates/approvals and manual admin bookings in this period. The first
working dispatch date after the break is Monday, 4 January 2027, subject to
normal capacity, notice and booking horizon. Active bookings on 21 December are moved once to 18 December by migration 0025, with an audit of original dates and slots. Cancelled/completed records remain unchanged.
This is a one-off date range in `lib/schedule.ts`, not a recurring annual rule.
