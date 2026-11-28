# SNP Dispatch security audit — 28 November 2026

Scope: `mani2939/SNPShippingScheduler` and `https://www.snpdispatch.com`. This is a source review, dependency audit, deployment-configuration review and non-destructive HTTP assessment. It is not a guarantee against compromise, a forensic investigation, a load test, or an independent penetration-test certification. Production customer records, emails, orders and photos were not modified for testing.

## Findings and remediation

| Priority | Finding | Result |
| --- | --- | --- |
| Critical (dependency severity) | Installed Next.js 16.3.5 fell inside published advisory ranges, including remote-code-execution advisories. The specific `use cache`, ImageResponse and image-optimization features involved were not found in application source; exploitation was not demonstrated. | Upgraded and pinned Next.js 16.4.6. Updated vulnerable transitive packages, including sharp and source-map-js. |
| High (dependency severity) | Vulnerable Zod version in the Blob SDK's OIDC/CLI configuration dependency chain. This code was not found handling customer input. | Updated Blob to 2.9.0 and explicitly overrode Zod to patched 4.6.6. Keep this override until the upstream dependency constraint is patched. |
| Medium | Admin logout only cleared the browser cookie. A copied signed token remained usable until its eight-hour expiry. Changing the admin password did not invalidate signed tokens. | Added hashed, expiring admin-session records and server-side logout revocation. Session validation binds to the current username, password hash and signing secret. Previous admin sessions are invalidated by this release. |
| Medium | JSON payloads were fully buffered before enforcing a character limit. UTF-8 byte length was not bounded during streaming. | Added a 4,096-byte streaming bound, cancellation of oversized streams, and object-only JSON parsing. Invalid JSON returns a generic client error. |
| Medium (defence in depth) | No application CSP restricted script execution. | Added per-request nonce-based CSP, restricted connections and forms, blocked framing, object embedding and base-tag changes. Nonced pages render dynamically. Inline scripts without an accepted nonce are blocked. Inline styles remain allowed for React and the current interface. WASM compilation remains allowed for local photo compression; arbitrary JavaScript eval is not allowed in production. |
| Low / defence in depth | API cache protection and browser capability headers were inconsistent. Admin login limits were per client only. | Added global API no-store headers, HSTS, Permissions-Policy and an additional shared admin-login limit. Existing frame, MIME-sniffing and referrer protections remain. |
| Maintenance | Dependency updates required manual attention. | Added weekly Dependabot configuration and a repeatable non-destructive HTTP verification script. Update PRs still require review and deployment. |

Initial npm audit: seven affected packages (one critical, six high; several share a transitive root cause). After remediation: zero reported vulnerabilities across production and development dependencies in the lockfile. This is a point-in-time result, not coverage of undisclosed vulnerabilities or every embedded binary.

Advisory references:
- https://github.com/advisories/GHSA-673q-mjm6-r5xr
- https://github.com/advisories/GHSA-2464-fhr4-w9xw
- https://github.com/advisories/GHSA-mrhx-c7xc-m3w5

## Controls reviewed

- Customer authentication: salted scrypt password hashes; cryptographically random, hashed customer session and account-link tokens; verified-email requirement; single-use expiring reset links; session invalidation after password reset; HttpOnly/Secure cookies; generic account-email responses.
- Admin access: each admin API requires admin authentication. Customer cookies cannot authorize admin operations. Signed sessions are now also checked against revocable database records. Authentication fails closed on database/configuration errors.
- Cross-site requests: mutation endpoints check request Origin; live probes use an untrusted origin and expect rejection. Cookies also use SameSite restrictions.
- Customer-data isolation: addresses, order history, bookings and profile edits derive account ownership from the authenticated session. Order photo metadata and reads enforce the owning customer. Customer-supplied account IDs cannot select another account for self-service profile writes.
- Database access: request values in reviewed query paths use SQL parameters. Database connection normalization retains certificate verification for legacy SSL modes.
- Uploads: admin-only upload, streamed request bound, image byte signatures, fixed served MIME types, no SVG upload, per-order photo limit, private/no-store gallery responses and sandboxed photo responses.
- Storage: Vercel metadata confirms the linked Blob store has **private** access. The application proxies authorized photo access; Blob URLs/tokens are not returned to the gallery. Existing tests cover 30-day access expiry, durable deletion retries and account erasure. The real production cleanup backlog and backup copies were not inspected.
- Secrets: pattern-scanned 537 objects reachable from the available Git history. The only credential-URL match was the intentional `db.example.com` password fixture in `tests/database-url.test.mjs`. No actual secret was identified by this scan. Environment values were not decrypted. Vercel lists application credentials as sensitive and Node.js 24.x as the project runtime.
- Deployment: Vercel authentication protection is enabled for non-custom-domain deployments. Production custom domains are intentionally public. Provider account MFA, member permissions and complete access history were not verified.

## Verification

- `npm test`: 54 tests passed, including new admin-token revocation, credential rotation, expired sessions, malformed tokens, streaming size limits and CSP tests.
- `npm run build`: production build and TypeScript checks passed on Next.js 16.4.6.
- `npm audit`: zero known vulnerabilities after the dependency updates.
- Isolated HTTP integration against a disposable local PostgreSQL-compatible database: successful customer/admin sign-in; Secure/HttpOnly/SameSite cookie flags; rejection of customer-to-admin escalation and cross-customer photo access; self-scoped profile updates; admin profile edits; replay rejection after admin/customer logout; password-reset session invalidation; admin login rate limiting.
- `node scripts/security-check.mjs http://127.0.0.1:3006`: 41 checks passed. These cover anonymous and forged-cookie access, Origin rejection on mutation routes, malformed/oversized JSON, no-store responses, security headers and matching, fresh script nonces in rendered HTML.
- Repeat the same safe public checks after deployment: `node scripts/security-check.mjs https://www.snpdispatch.com`. This script does not try passwords, send account email or change production customer records.

## Remaining actions and limitations

1. **Add MFA to the site's admin sign-in (medium).** It currently has one configured username/password and no second factor. Use a unique password and restrict who can access it. Ensure the owning GitHub, Vercel, email and database accounts use MFA as well. Account MFA status was not available to this audit.
2. **Review release access (medium).** GitHub reports `main` is unprotected and has no rulesets. Branch protection was not enabled because this project currently uses the owner's requested direct-to-main release workflow. Restrict repository write access and consider a protected release workflow with mandatory security checks.
3. **Verify the active Vercel firewall (unverified).** Its API denied access to the configuration; no authenticated Vercel CLI was installed as a fallback. Reconnect Vercel with firewall-read access or have the team owner review managed rules, rate limits and attack-mode settings. Existing provider protections were not removed or changed.
4. **Verify database privileges and recovery (unverified).** Runtime-role permissions, separate preview/production databases, database provider accounts, point-in-time recovery, backup retention and restore success were not tested. Several integration-provided database environment variables are scoped to both preview and production. Confirm preview deployments cannot reach production data, and give runtime connections only required privileges, with separate credentials for migrations where practical.
5. **Add operational detection (recommended).** Review failed sign-ins, changes to deployment configuration, database activity and photo-cleanup failures; alert on unusual activity. A complete admin-action audit trail and provider log-retention assessment were outside these changes. No conclusion about historical compromise can be drawn from this review.
6. Re-run tests, audit and HTTP checks after dependency/configuration changes. Review and deploy security update PRs promptly. A full independent authenticated penetration test and infrastructure/account review provide additional coverage.

Rollout note: admins need to sign in again after deployment. Customers keep their existing sessions. No customer data migration is required; migration 0016 only creates the admin-session table/index.
