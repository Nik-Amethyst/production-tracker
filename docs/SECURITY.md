# Security review: OWASP Top 10:2025

A review of the Production Tracker against the [OWASP Top 10:2025](https://owasp.org/Top10/2025/)
and the [OWASP Next.js Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Nextjs_Security_Cheat_Sheet.html),
done on 28 Nov 2026 on the `hardening` branch. Decisions: ADR-30 (sign-in and roles) and ADR-31
(this hardening). This is a prototype on demo data; the last section lists what a production
deployment would still need.

**Second pass, 1 Dec 2026** (branch `customer-hardening`): the customer side added since (portal
ADR-38/40/41/42, design approval ADR-43, Google sign-in ADR-44) was reviewed against the same ten
categories, after a code review of those features. Rows marked **1 Dec** are from that pass; the
summary is in [the customer-side section](#customer-side-review-1-dec-2026).

## How to read this

Each row says what the risk means for this app, what the app does about it, where that lives
in the code, and the test that proves it. **Fixed in review** marks a gap this review found and
closed.

## A01 Broken Access Control

| Check | In the app | Evidence |
|---|---|---|
| Every change is authorised on the server | Each server action calls `authorize(permission)`; pages only hide controls | `src/lib/session.ts`; `tests/e2e/auth.spec.ts` (role taken away mid-session is refused) |
| No action can be added without a check | Static test reads every `'use server'` file; each export must call `authorize`, `authCtx`, `as` or `currentUser` | `tests/unit/server-actions-guarded.test.ts` |
| Read-only action guarded | **Fixed in review:** `previewLinesAction` had no session check; now needs `receipts.manage` | `src/app/(app)/receipts/actions.ts` |
| Route handlers guarded | CSV export returns 401 without a session; middleware redirects earlier | `src/app/(app)/lots/export/route.ts`; `auth.spec.ts` |
| Inspection belongs to QA | Step actions pick the permission from the order's current operation on the server | `src/app/actions.ts` (`stepPermission`) |
| Identity never from the client | The actor is the session user; the browser no longer sends a name | ADR-30 |
| Open redirect | **Fixed in review:** `?next=/%09/evil.example` passed the old check (browsers drop the tab). Now parsed as a URL and kept only on this origin | `src/lib/safe-next.ts`; `tests/unit/safe-next.test.ts`; `auth.spec.ts` |
| CSRF | Server actions are POST with Next's Origin/Host check; session cookie is `SameSite=Lax`; no `allowedOrigins` widening. Next 15.5 is not affected by CVE-2026-27978 (16.x only) | `next.config.ts` |
| SSRF | One outbound request: the Google token exchange (ADR-44), to a URL from configuration only, never from the request; 10-second timeout. **1 Dec:** an override must be `https` (plain `http` only to localhost, for the e2e stand-in), or Google sign-in stays off | `src/lib/google-oauth.ts` (`googleConfig`, `exchangeCode`); `tests/unit/google-oauth.test.ts` |
| Customer accounts see only their own data (ADR-38) | `CUSTOMER` holds only `portal.order` and `portal.approve`, so every staff action refuses it; staff layouts and the lot CSV send customers away; the portal filters by the session's customer, never a form value; another customer's order is a 404 | `src/lib/session.ts` (`requireStaff`, `requireCustomer`); `tests/e2e/portal.spec.ts`; `tests/integration/customer-portal.test.ts` |
| Customers are not sent staff data in the page source | **Fixed in the 1 Dec review:** the portal board passed whole order cards (worker, machine, stock shortages) to a client component, and props travel in the RSC payload even when hidden. The portal now passes `forCustomer(order)` and only id, code and version to the approval panel | `src/lib/portal-orders.ts`; `tests/e2e/customer.spec.ts` (checks the raw page source); `tests/unit/item-progress.test.ts` |
| Every staff action refuses a customer | Each of the 45 staff server actions is called with a real customer session: refused, nothing changed, the refusal logged; a test fails if a new action is not in the list | `tests/integration/customer-actions.test.ts` |
| A customer approves only their own orders (ADR-43) | `decideApprovalAction` loads the order by code and refuses it unless its customer is the session's, with the same answer as a missing order; the version check refuses a stale page | `src/app/(portal)/portal/actions.ts`; `tests/e2e/portal.spec.ts`; `tests/integration/customer-approval.test.ts` |
| Public sign-up cannot make staff | `signUpAction` is public like sign-in, but `addCustomerAccount` always writes role `CUSTOMER`; staff cannot edit a customer account's role | `src/modules/identity/service.ts`; `server-actions-guarded.test.ts` lists it as public |

## A02 Security Misconfiguration

| Check | In the app | Evidence |
|---|---|---|
| Content Security Policy | **Added in review:** per-request nonce CSP, `script-src 'self' 'nonce-…' 'strict-dynamic'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`. Styles allow inline (chart and dialog positioning; a style cannot run code) | `src/middleware.ts`; `tests/e2e/security.spec.ts` (headers, fresh nonce, no violations) |
| Other headers | **Added:** `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS behind HTTPS; `X-Powered-By` removed | `next.config.ts`, `src/middleware.ts` |
| Production build only | Docker and e2e run `next build` + standalone server; never `next dev` | `Dockerfile`, `playwright.config.ts` |
| No source maps or secrets in the browser | No `productionBrowserSourceMaps`, no `NEXT_PUBLIC_` variables, no secrets at all | `next.config.ts` |
| Demo accounts | Documented, one-click by design (ADR-30); `SEED_MODE=if-empty` keeps changed passwords | README |

## A03 Software Supply Chain Failures

| Check | In the app | Evidence |
|---|---|---|
| Known vulnerabilities in what ships | **Fixed in review:** `npm audit --omit=dev` went from 6 findings to **0**. PostCSS (inside Next) pinned to the patched 8.5.34 through `overrides`; the `shadcn` CLI moved to devDependencies (only its CSS is used, at build time) | `package.json` |
| Gate in CI | **Added:** `npm audit --omit=dev --audit-level=high` fails the build | `.github/workflows/ci.yml` |
| Updates | **Added:** Dependabot for npm, GitHub Actions and the Docker base image | `.github/dependabot.yml` |
| Reproducible installs | `npm ci` from the lockfile in CI and Docker | `Dockerfile` |
| Accepted | 4 moderate advisories remain in dev tooling only (esbuild through drizzle-kit, about esbuild's dev server, which drizzle-kit does not start) | `npm audit` |

## A04 Cryptographic Failures

| Check | In the app | Evidence |
|---|---|---|
| Passwords | scrypt (N=16384, r=8, p=1), 16-byte random salt per hash, constant-time compare | `src/modules/identity/password.ts` |
| Session tokens | 32 random bytes; the database stores only SHA-256, so a stolen database copy cannot be replayed | `src/modules/identity/service.ts` |
| Cookie | `HttpOnly`, `SameSite=Lax`, `Secure` behind HTTPS (`X-Forwarded-Proto`) or `COOKIE_SECURE=true`; the same for the 1-year `device` cookie (ADR-45), whose token is stored only as SHA-256 | `src/lib/session.ts`; `customer.spec.ts` |
| Transport | HSTS behind a TLS proxy; the app itself does not terminate TLS | `src/middleware.ts` |

## A05 Injection

| Check | In the app | Evidence |
|---|---|---|
| SQL | Drizzle query builder with bound parameters; the only raw `sql` is a static index definition; searches filter in memory | `src/modules/**` |
| XSS | React escapes output; no `dangerouslySetInnerHTML`; CSP as a second line | grep; `security.spec.ts` |
| CSV formula injection | Cells starting with `= + - @` are prefixed with `'` | `src/lib/csv.ts`; `tests/unit/csv.test.ts` (ADR-28) |
| Header injection | The CSV file name keeps only `[A-Za-z0-9._-]` | `src/app/(app)/lots/export/route.ts` |
| Input validation | Zod schemas in every module command; actions check id types | `src/modules/**` |

## A06 Insecure Design

| Check | In the app | Evidence |
|---|---|---|
| Business rules on the server | State machine, capacity, stock and the last-admin rule live in module commands, in one transaction with a version check | `src/modules/production`, `identity` |
| Abuse of sign-in | **Removed at the user's request (ADR-39):** no lockout; failures are logged, see A07 | |
| Self-lockout | An admin cannot demote or deactivate themselves; the last active admin cannot be removed | `tests/integration/identity.test.ts` |
| Separation of duties | QA, not operators, decides inspections and holds lots | ADR-30 |

## A07 Authentication Failures

| Check | In the app | Evidence |
|---|---|---|
| Brute force | **Fixed in the 1 Dec review (ADR-45):** ADR-39 had left guessing unlimited. After 5 failures for a username in 15 minutes, each try must wait 5 seconds after the last failure; a browser that signed in as that user before (device cookie) is not slowed, so an attacker cannot keep the real user out. Change password: no wait, but 5 wrong current passwords end the session. Throttled tries logged once a minute | `service.ts` (`signInCooldown`, `knownDeviceOf`); `tests/integration/identity.test.ts` |
| Username enumeration | One message for unknown user, wrong password and deactivated user. **Fixed in review:** an unknown username skipped scrypt, so timing told them apart; it now verifies against a dummy hash | `service.ts` (`signIn`) |
| Password policy | **Raised in review:** 8 characters minimum for new and changed passwords (the seeded demo accounts keep `demo`) | `MIN_PASSWORD` |
| Change password | **Added:** needs the current password; ends the user's other sessions | `changeOwnPassword`; `users.spec.ts` |
| Session lifetime | 12 hours absolute; sign-out deletes the session; role or password change and deactivation end sessions; expired rows are purged at sign-in | identity tests |
| Session fixation | A new random token on every sign-in | `signIn` |
| Sign in with Google (ADR-44) | Authorization code with PKCE; `state` and `nonce` from a 10-minute httpOnly cookie; ID token checked for issuer, audience, expiry, nonce and a verified email; accounts keyed by Google's `sub`, never linked by email (sign-up does not verify email, so that would be a takeover); customers only; deactivated accounts refused and logged | `src/lib/google-oauth.ts`; `src/modules/identity/google.ts`; `tests/unit/google-oauth.test.ts`; `tests/integration/google-sign-in.test.ts`; `tests/e2e/google.spec.ts` |

## A08 Software or Data Integrity Failures

| Check | In the app | Evidence |
|---|---|---|
| Record integrity | Order events, stock ledger and security log are append-only; commands write them in the same transaction | ADR-3 |
| Untrusted deserialisation | None: server action arguments are plain values, validated by Zod | |
| Build integrity | Lockfile, `npm ci`, CI builds the same Docker image that runs | `ci.yml` |

## A09 Security Logging and Alerting Failures

| Check | In the app | Evidence |
|---|---|---|
| Security events recorded | **Added:** `security_events`: sign-in, failed sign-in (with the reason), sign-out, refused action (with the permission), user created, changed, deactivated, reactivated, deleted, password changed | `src/modules/identity/audit.ts`; identity tests |
| Visible to someone | Users page → *Security log*, latest 50 | `users.spec.ts` |
| Machine-readable | Each event is also one `[security] {json}` line on stdout (warn level for failures and refusals) for a log shipper to alert on | `audit.ts` |
| No secrets in logs | Passwords are never logged; a test checks a wrong password does not appear | identity tests |

## A10 Mishandling of Exceptional Conditions

| Check | In the app | Evidence |
|---|---|---|
| Fail closed | **Fixed in review:** a failing session lookup now means "signed out", not an unhandled error | `src/lib/session.ts` |
| Actions never throw to the client | Every action wraps its command and returns a generic message for unexpected errors | `src/app/**/actions.ts` |
| Error pages | **Added:** `(app)/error.tsx`, `error.tsx`, `global-error.tsx` show a reference (digest), never the error | `src/app` |
| Transactions | A rule violation rolls back the whole command, including its log rows | `src/shared/db/command.ts` |

## Customer-side review, 1 Dec 2026

What the second pass checked on the customer side, by category, and what it changed. Tests named
here run in CI with the rest.

| | Checked | Found and fixed |
|---|---|---|
| A01 Access control | Every staff server action called with a real customer session (45 of them; a new one must be added to the list or the test fails); portal pages filter by the session's customer; two customers in two browsers; Order again with another's code; a customer with an account cannot be deleted under it | **Staff data in the page source:** the portal board and the approval panel passed whole order cards (worker, machine, stock shortages) to client components, so they reached the browser in the RSC payload although hidden on screen. Now `forCustomer()`; the e2e test reads the raw source. **Orphaned accounts:** deleting a customer with a portal account is refused; an account without its customer cannot sign in (it used to loop between `/portal` and `/`) |
| A02 Misconfiguration | Security headers and the CSP on `/signup`, the Google hand-off and every portal page, with the approval form open, without violations; the Google secret is not in the browser bundle | Covered by `security.spec.ts` now. **Behind a proxy, set `APP_URL`**: otherwise the Google redirect address is built from the request's `Host` / `X-Forwarded-Host` (Google refuses unregistered addresses, so a forged host cannot complete a sign-in, but `APP_URL` removes the dependence) |
| A03 Supply chain | `npm audit --omit=dev` | 0 findings; no dependency added for Google sign-in |
| A04 Cryptography | Google state, nonce and PKCE verifier are 32 random bytes; the pending Google sign-up token is stored as SHA-256 | The ID token is trusted without a signature check only because it comes from the token endpoint over TLS: **endpoint overrides must now be `https`** |
| A05 Injection | No raw HTML, all SQL bound; customer-typed text (organisation, case, Google name) is escaped by React and guarded in the CSV export | Nothing new |
| A06 Insecure design | Customers order only for their own organisation (the request's `customerId` is ignored), only normal priority (the request's `priority` is ignored), only offered products, quantities 1–100, at most 20 items | An archived organisation is told it can no longer order, instead of "choose another customer" |
| A07 Authentication | Password guessing, Google linking, session replay after sign-out, deactivation and password change ending sessions | **Unlimited guessing (ADR-39) replaced by a 5-second cooldown after 5 failures (ADR-45)**, which known devices skip, so it can never become a lockout (the second review showed a plain cooldown could); Change password ends a session after 5 wrong current passwords |
| A08 Integrity | The Google state cookie can be edited by its owner | **Its fields are checked again on return:** `next` goes through `safeNext`, `mode` is one of two values; e2e edits the cookie to `//evil.example` and lands on `/portal` |
| A09 Logging | Customer sign-up, Google sign-in and linking, throttled attempts, refused actions | **Refused Google sign-ins** (no sign-in in progress, state mismatch, code refused, bad token) are now in the security log |
| A10 Exceptions | `?error=__proto__` and similar on `/login` and `?google=` on the portal; a malformed Google address | **`/login?error=__proto__` crashed the sign-in page** (prototype lookup); now `Object.hasOwn`. Building the Google address can no longer throw a 500 |

**Accepted for the prototype:** sign-up says "Username X is taken" (usual for sign-up forms, and
needed to pick another); sign-up and ordering have no per-IP limits (see below).

## What a production deployment would still need

- **Single sign-on** through the company's identity provider, with multi-factor authentication.
- **Sign-up approval or invites, a CAPTCHA and email verification** for customer accounts: sign-up is open and instant in the prototype (ADR-38), so anyone can create a customer and place orders.
- **Sign-in and sign-up rate limits** per IP at the proxy; the app's own cooldown is per username (ADR-45), so it does not stop one source trying many usernames or creating many customers.
- **`APP_URL` set** to the public address whenever Google sign-in is on behind a proxy.
- **21 CFR Part 11 electronic signatures**: re-enter the password to sign a QA release, and record the meaning of the signature.
- **Log shipping and alerting** on the `[security]` lines, with retention rules.
- **`__Host-` cookie prefix** once the app only runs behind HTTPS.
- **Backups and encryption at rest** for the SQLite file, or a managed database (ADR-2).
- **A penetration test.** This review was done by reading the code and testing it, not by an independent tester.
