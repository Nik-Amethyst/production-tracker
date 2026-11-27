# OWASP Top 10:2025 hardening Implementation Plan

> **For agentic workers:** executed inline (native). Steps use checkbox (`- [ ]`) syntax.

**Goal:** Review the app against the OWASP Top 10:2025 and the OWASP Next.js cheat sheet, fix what
a prototype should fix, and document the rest in `docs/SECURITY.md`.

**Context:** the user asked (28 Nov) for improvement research plus an OWASP Top 10 review, run
unattended. No brainstorming round: the scope is a review whose findings decide the work. Each
fix below comes from a finding.

## Findings → tasks

| OWASP 2025 | Finding | Task |
|---|---|---|
| A01 Broken Access Control | `previewLinesAction` has no session check | 3 |
| A01 | No guard that a future server action checks the role | 3 (static test) |
| A02 Security Misconfiguration | No security headers; `X-Powered-By` sent | 2 |
| A03 Supply Chain | `shadcn` CLI is a runtime dependency; PostCSS advisory in Next; no audit in CI | 1 |
| A06 Insecure Design / A07 Auth | No sign-in throttling | 3 |
| A07 Authentication Failures | Unknown username skips scrypt (timing reveals usernames); 4-char passwords; no password change; expired sessions never purged | 3, 5 |
| A09 Logging & Alerting | No record of sign-ins, refusals or user changes | 4 |
| A10 Exceptional Conditions | An exception in the session lookup escapes the action; no error boundary pages | 3, 6 |
| A04 Crypto, A05 Injection, A08 Integrity | Reviewed, no change needed (scrypt, hashed tokens; Drizzle parameters, React escaping, CSV guard; append-only log, `npm ci`) | 7 (document) |

### Task 1: supply chain (A03)
- [ ] Move `shadcn` to devDependencies; `npm audit fix` (non-breaking); `overrides.postcss` to the
  patched 8.5.x; CI step `npm audit --omit=dev --audit-level=high`; `.github/dependabot.yml`.

### Task 2: headers (A02)
- [ ] Middleware sets a per-request nonce CSP (`script-src 'self' 'nonce-…' 'strict-dynamic'`,
  `style-src 'self' 'unsafe-inline'`, `frame-ancestors 'none'`, `form-action 'self'`,
  `base-uri 'self'`, `object-src 'none'`), on every page including /login.
- [ ] `next.config` headers: `X-Content-Type-Options: nosniff`, `Referrer-Policy:
  strict-origin-when-cross-origin`, `X-Frame-Options: DENY`, `Permissions-Policy` (camera, mic,
  geolocation off), HSTS only when `COOKIE_SECURE`/HTTPS; `poweredByHeader: false`.
- [ ] e2e: response headers present; no CSP violation on the dashboard and board.

### Task 3: authentication and access (A01, A06, A07, A10)
- [ ] Unknown username runs a dummy scrypt verify (constant work).
- [ ] Throttle: 5 failed sign-ins per username in 15 minutes → refused until the window passes
  ("Too many failed sign-ins. Try again in N minutes."), in memory (single instance, ADR-2).
- [ ] New and changed passwords at least 8 characters (demo accounts keep `demo`).
- [ ] Purge expired sessions on sign-in.
- [ ] `authorize` fails closed when the lookup throws; `previewLinesAction` needs a session.
- [ ] Unit test: every exported function of every `'use server'` file calls `authorize`,
  `authCtx` or `currentUser` (or is listed as public: sign-in).

### Task 4: security log (A09)
- [ ] `security_events` table in identity: sign-in ok/failed/throttled, sign-out, refused
  permission, user created/updated/deactivated/reactivated/deleted; who, target, when, detail.
- [ ] Users page: *Security log* (latest 50). Console line per event.

### Task 5: change own password (A07)
- [ ] User menu → *Change password*: current + new (8+); ends other sessions, keeps this one.

### Task 6: error pages (A10)
- [ ] `src/app/(app)/error.tsx` and `src/app/global-error.tsx`: generic message, digest only,
  *Try again*.

### Task 7: docs
- [ ] `docs/SECURITY.md`: OWASP Top 10:2025 table with status and evidence; ADR-31; README,
  summary, AI_USAGE, interview prep; counts.
