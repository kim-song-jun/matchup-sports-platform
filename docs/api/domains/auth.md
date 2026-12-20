# Domain Contract — Auth And Onboarding

## Source Of Truth Priority

1. `apps/v1_api/src/auth/auth.controller.ts`, `email-link.controller.ts`, `account-recovery.controller.ts`, `phone-verification-public.controller.ts`
2. `apps/v1_api/src/auth/dto/` (`login.dto.ts`, `login-step-up.dto.ts`, `register.dto.ts`, `link-email.dto.ts`, `kakao-login.dto.ts`, `apple-login.dto.ts`, `social-profile.dto.ts`)
3. `apps/v1_api/src/auth/auth.service.ts`, `account-recovery.service.ts`, `login-security/` (attempt counting, spray detection, step-up challenges)
4. `apps/v1_api/src/auth/*.spec.ts`
5. `apps/v1_web/src/lib/api-client.ts`, `apps/v1_web/src/hooks/use-v1-api.ts`

## Endpoint Matrix

| Method | Path | Auth | Request | Response |
|---|---|---|---|---|
| `GET` | `/api/v1/auth/me` | user | headers only | current user, profile, onboarding summary, `termsCompliance`, `analyticsUserId`, `memberAccess` |
| `POST` | `/api/v1/auth/login` | none | `LoginDto { email, password }` | session cookie + user snapshot, **or** `200 { stepUp }` with no session (see [Email login step-up](#email-login-step-up)) |
| `POST` | `/api/v1/auth/login/step-up/verify` | none | `{ challengeToken, code }` (`code` = 6 digits) | same response and cookie as a completed `login` |
| `POST` | `/api/v1/auth/login/step-up/resend` | none | `{ challengeToken }` | `{ expiresAt, resendAvailableAt }` |
| `POST` | `/api/v1/auth/dev-session` | user (header identity) — **404 in production mode** (alpha included) | empty body | issues signed `teameet_v1_session` cookie for an already-header-authenticated caller |
| `POST` | `/api/v1/auth/register` | none | `RegisterDto` + current required document IDs; `password` follows the [password rule](#password-rule) | session cookie + onboarding/terms route |
| `POST` | `/api/v1/auth/kakao` | none | `{ code, redirectUri? }` | social session + onboarding route |
| `POST` | `/api/v1/auth/kakao/token` | none | `{ accessToken }` (10-4096 chars) | same as `/auth/kakao` — both resolve the user through one shared path |
| `POST` | `/api/v1/auth/apple/nonce` | none | empty body | `{ nonce }` (signed, 5 min TTL) |
| `POST` | `/api/v1/auth/apple` | none | `{ identityToken, nonce, fullName? }` | social session + onboarding route |
| `POST` | `/api/v1/auth/social-terms` | user | `{ requiredTermsAccepted: true, ageConfirmed: true, acceptedTermsDocumentIds: uuid[] }` | social session + onboarding route |
| `POST` | `/api/v1/auth/social-profile` | user | `SocialProfileDto` | compatibility profile completion (also finishes a deferred profile) |
| `POST` | `/api/v1/auth/social-profile/defer` | user | empty body | defer the profile without requiring email/password setup; `409 SOCIAL_PROFILE_DEFER_UNAVAILABLE` for a signup that has a Kakao login row |
| `POST` | `/api/v1/auth/link/kakao` | user (finished signup; session issued ≤ 30 min ago) | `{ code, redirectUri }` (web) **or** `{ accessToken }` (native) | `{ provider, alreadyLinked, mergedPendingAccount, authProviders }` — see [Linking a social login while signed in](#linking-a-social-login-while-signed-in) |
| `POST` | `/api/v1/auth/link/apple` | user (same) | same body as `/auth/apple` (`identityToken`, `nonce` from `/auth/apple/nonce`, `fullName?`, `authorizationCode?`) | same as `link/kakao` |
| `POST` | `/api/v1/auth/link/pending` | user (same) | `{ linkToken }` — the `details.linkToken` of a [sign-in-then-link](#sign-in-then-link) `409` | same as `link/kakao`; `400 SOCIAL_LINK_TOKEN_INVALID` for a forged, expired or other-purpose token |
| `POST` | `/api/v1/auth/link/email/request` | user (finished signup; session issued ≤ 30 min ago) | `{ email }` | `{ sent: true, maskedTarget, expiresInSeconds, resendAvailableInSeconds, devCode? }` — see [Adding an email login to a social account](#adding-an-email-login-to-a-social-account) |
| `POST` | `/api/v1/auth/link/email/verify` | user (finished signup) | `{ code }` (6 digits) | `{ emailLinkToken, expiresInSeconds }` |
| `POST` | `/api/v1/auth/link/email/complete` | user (finished signup) | `{ emailLinkToken, password, passwordConfirm }`; `password` follows the [password rule](#password-rule) | `{ linked: true, email }` |
| `POST` | `/api/v1/verification/email/request` | user | empty body | `{ sent: true, channel: "email", target (masked), expiresAt, devCode? }`, or `{ sent: false, alreadyVerified: true, channel: "email" }` — see [Verifying the signed-in account's email](#verifying-the-signed-in-accounts-email) |
| `POST` | `/api/v1/verification/email/confirm` | user | `{ code }` (6 digits) | `{ verified: true, channel: "email", verification: { emailVerified, phoneVerified } }` |
| `POST` | `/api/v1/auth/identities/unlink` | user (finished signup, not an operator; session issued ≤ 30 min ago) | `{ provider: "kakao" \| "apple" \| "email" \| "naver" }` | `{ provider, authProviders }` + a re-signed `teameet_v1_session` cookie — see [Removing a login method](#removing-a-login-method-and-signing-out-other-devices) |
| `POST` | `/api/v1/auth/sessions/revoke-others` | user | empty body | `{ revoked: true }` + a re-signed `teameet_v1_session` cookie — same section |
| `GET` | `/api/v1/auth/check-email` | none | `?email=` | `{ available: boolean }` |
| `GET` | `/api/v1/auth/check-nickname` | optional | `?nickname=` | `{ available: boolean }` |
| `GET` | `/api/v1/terms/current?context=signup\|tournament_application\|footer` | optional user | active context | effective current documents; signup adds per-user compliance |
| `POST` | `/api/v1/terms/consents` | user | `{ documentIds: uuid[] }` | append-only acceptance result + compliance |
| `GET` | `/api/v1/terms/privacy-notice` | user | headers only | `{ required, notice }` — see [Privacy policy change notice](#privacy-policy-change-notice) |
| `POST` | `/api/v1/terms/privacy-notice/acknowledge` | user | `{ documentId: uuid }` | `{ documentId, acknowledgedAt }`, idempotent — same section |
| `GET` | `/api/v1/onboarding` | user | headers only | onboarding resume summary |
| `PATCH` | `/api/v1/onboarding/preferences` | user | `UpdateOnboardingPreferencesDto` | updated onboarding summary |
| `POST` | `/api/v1/onboarding/complete` | user | empty body | completed onboarding summary |
| `POST` | `/api/v1/onboarding/defer` | user | `{ reason?: "skip_now" \| "later" \| "unknown" }` | deferred onboarding summary |
| `POST` | `/api/v1/auth/phone/issue` | none | `{ phone }` | `{ expiresAt, devCode? }` |
| `POST` | `/api/v1/auth/phone/verify` | none | `{ phone, code, purpose?: "signup" \| "password_reset" }` | `{ verified, proofToken, proofExpiresInSeconds, registered, withdrawalPendingUntil }` |
| `POST` | `/api/v1/auth/recovery/find-account` | none | `{ phone, proofToken, email?, emailProofToken? }` — the optional pair is a mailbox proof, both or neither (`400 VALIDATION_ERROR` otherwise) | `{ providers, hasPassword, withdrawalPending, maskedEmail, emailProofAvailable, withdrawalPendingUntil }`; `maskedEmail` and `withdrawalPendingUntil` are `null` unless the mailbox proof is for this account's own email — see [Lookup by phone number](#lookup-by-phone-number) |
| `POST` | `/api/v1/auth/recovery/email/request` | none | `{ email }` | `{ sent: true, expiresAt, devCode? }` |
| `POST` | `/api/v1/auth/recovery/email/confirm` | none | `{ email, code }` | `{ verified, proofToken }` |
| `POST` | `/api/v1/auth/recovery/email/find-account` | none | `{ email, proofToken }` | after email proof: `{ providers, hasPassword, withdrawalPending, maskedEmail, emailProofAvailable, withdrawalPendingUntil }`; finds an `active` account first, then a `withdrawal_pending` one |
| `POST` | `/api/v1/auth/recovery/email/reset-password` | none | `{ email, proofToken, newPassword }`; `newPassword` follows the [password rule](#password-rule) | `{ ok: true }`; changes `active` accounts only. A `withdrawal_pending` holder gets `403 ACCOUNT_WITHDRAWAL_PENDING` with `details: { withdrawalPendingUntil }` (ISO or `null`) and nothing is written — see [Account enumeration](#account-enumeration) |
| `POST` | `/api/v1/auth/withdrawal/cancel` | none (the token is the credential) | `{ token }` | login-shaped session response + `teameet_v1_session` cookie |

Account deletion is not on this controller — see `POST /api/v1/me/withdrawal-request`
in [Users](./users.md). Taking it back is `POST /auth/withdrawal/cancel`, described below.

`registered` on `phone/verify` says whether a `v1_users` row still holds that number, whatever its status. It is computed only
after the code matched, and `phone/issue` still reveals nothing. A number is released by the final deletion — the admin delete flow
(`DELETE /admin/users/:userId`) or the automatic one after the withdrawal grace period — which overwrites it, or, for an abandoned
social signup, by the lazy release below; an account moved to `deleted` through `changeUserStatus` keeps its number, so it
still reports `registered=true`. `POST /auth/register` answers `409 PHONE_CONFLICT` with the same lookup, but only after it checked
the phone proof: a call without a valid, unexpired proof for that number gets `400 PHONE_NOT_VERIFIED` whether or not the number is
held, and nothing is read about the holder first. A proven call that loses the race for the number to another signup (unique-index
violation on `v1_users.phone`) gets the same `409 PHONE_CONFLICT` instead of a 500.

`proofExpiresInSeconds` is how long `proofToken` stays valid (600 today, the same constant that signs the token). Signup now starts
with this verification, so the answer to "did the proof run out?" comes from the server and the web counts down to it; a register
call that arrives after it still gets `400 PHONE_NOT_VERIFIED`, and the form re-verifies in place without losing its input.

### A number held by an abandoned social signup

A social signup saves its number onto the account the moment an SMS code (or Kakao) confirms it, and phone-first signup makes that
the first step, so a signup nobody finishes would keep the number from everyone else. When the holder is an empty signup on the
terms or profile step (no password, no second login, no activity, not an operator) that has not been updated for 24 hours, the number
is released **only after the caller proved it**: in `phone/verify` (reported as `registered=false`), in `POST /auth/register` with a
valid `phoneProofToken`, in `/verification/phone/confirm`, and for a Kakao-supplied number in `POST /auth/social-profile`. The release
writes a `user_phone` status log `signup -> released` with reason `expired_signup_lazy`. Without proof nothing is released and
nothing changes in the answers above.

### A number held by a withdrawal waiting out its grace period

A withdrawn account keeps its `phone` for the 30-day grace period (`WITHDRAWAL_GRACE_DAYS`), then an hourly job destroys it
(see [Users](./users.md)). While it waits the number stays taken, so the person who asks for it is told who holds it, **only after
the code proved the number is theirs**:

- `phone/verify` adds `withdrawalPendingUntil` (ISO instant, `null` when the holder is not a withdrawal or the number is free). `registered`
  keeps meaning "a row holds this number". This is kept on purpose: the signup screen tells a person who types a held number when it frees
  up, and only the account-lookup result hides the date. `purpose` is chosen by the caller, so withholding it for `password_reset` alone would
  protect nothing.
- `recovery/find-account` finds the `withdrawal_pending` holder when no `active` account has the number (the `active` one wins if both ever
  matched) and answers `withdrawalPending: true`. The end date (`withdrawalPendingUntil`) and `maskedEmail` come back only with a mailbox
  proof for that account — see [Lookup by phone number](#lookup-by-phone-number). A number can be reassigned to someone else, so the
  `find-account` answer to an SMS proof alone never carries the previous holder's email hint or end date (`phone/verify` above still carries the date). Active holders get `withdrawalPending: false` and `null` dates.
- `/verification/phone/confirm` for an unfinished social signup adds `details.withdrawalPendingUntil` to the sign-in-then-link
  `PHONE_CONFLICT` when the holder is a withdrawal. The key is absent for other holders.
- `/auth/social-profile` does the same for its sign-in-then-link `PHONE_CONFLICT`, which only carries a link token once the number is
  proven (the Kakao-supplied number or an SMS-verified one). The token-less advice never carries the key.

`withdrawalPendingUntil` is the latest `withdrawal_pending` status-log time plus 30 days, `null` when that log is missing. The job runs hourly, so the number can stay held for up to about an hour past that instant. Nothing before the
code (`phone/issue`, `/verification/phone/request`, a wrong code) says anything about the holder.

## Session Model

Auth does not issue JWT access/refresh tokens. `AuthController` is wrapped in
`V1SessionCookieInterceptor`, and every success path above (except the two `check-*` probes and
`apple/nonce`) ends by minting the same stateless, signed `teameet_v1_session` httpOnly cookie
(`v1.<payload>.<HMAC>`, no server-side session table). There is no `/auth/refresh` endpoint —
the session is re-derived from the cookie on each request by `V1AuthGuard`.

The payload carries `V1User.sessionEpoch` as it was at issue time (`ep`; cookies from before the field read as 0).
`V1AuthGuard`, `OptionalV1AuthGuard` and the realtime handshake only resolve the user when the cookie's epoch equals the
current one (`v1IdentityUserWhere`), so bumping it revokes every cookie issued before on every device: a password reset
by email, a withdrawal request, removing a login method and `POST /auth/sessions/revoke-others` do. A revoked cookie answers `401 UNAUTHENTICATED`, is anonymous on optional routes,
and fails the socket handshake. Logout still only clears this device's cookie.

`POST /api/v1/auth/login` verifies `LoginDto { email (min 3), password (min 8) }` against
`V1AuthIdentity` (`provider = email`) with a hashed password compare. Wrong email or password both
return `401 UNAUTHENTICATED` ("Email or password is incorrect") — the two failure modes are not
distinguished. A non-active identity or account status returns `403 PERMISSION_DENIED`, except a
`withdrawal_pending` account status, which returns `403 ACCOUNT_WITHDRAWAL_PENDING`.

### Taking a withdrawal back

A `withdrawal_pending` account that signs in with its own credentials — the right password on `login` (or `login/step-up/verify`),
a verified Kakao token on `kakao` / `kakao/token`, or a verified Apple token on `apple` — still gets
`403 ACCOUNT_WITHDRAWAL_PENDING`, now with `details: { withdrawalCancelToken, expiresInSeconds: 600 }`. A wrong password answers the
generic `401` and a login matched only by email or phone (account linking) gets the bare refusal without `details`, so the state
is never shown to someone who has not proven the credentials. The token is signed with the proof-token secret
(`withdrawal_cancel:{userId}:{sessionEpoch}:{exp}`), lives 10 minutes and is bound to the epoch read with the credentials.

`POST /auth/withdrawal/cancel { token }` (10/min) sets the account back to `active`, bumps `sessionEpoch` (so the token works
once), writes a `v1_status_change_logs` row (`withdrawal_pending` → `active`) and answers like a completed login, including the
session cookie. Teams, rosters and push registrations the request released are **not** restored. Failures:
`400 WITHDRAWAL_CANCEL_TOKEN_INVALID` (bad, expired, replayed, or the account is no longer `withdrawal_pending`) and
`409 WITHDRAWAL_ALREADY_PROCESSED` (an admin already deleted the account). Neither login-attempt record nor step-up state is
touched by a cancel. The admin user detail shows the withdrawal request message only while the account is `withdrawal_pending` or `deleted`.

Any `withdrawal_pending` account can be taken back, including one an admin put there through `changeUserStatus`: `withdrawal_pending`
is the account owner's own state, and operator sanctions use `suspended` / `blocked`, which are never cancellable.

The cancel response does not say what the request released. Clients must show fixed copy that teams, rosters and push
registrations are not restored and the person has to rejoin or register them again.

## Email login step-up

Email login adds one email-code step when the password check alone is not trustworthy enough.
Social login (Kakao, Apple) is never counted and never asked for it.

**When it applies** (decided before the password is looked at):

- the email (lower-cased, trimmed) has failed **3 or more** times in the last 15 minutes, counted since its last completed login; or
- a password-spray attack is *active*: in the last 10 minutes there were at least 30 failed logins across at least 10 distinct emails,
  and the last such detection is under 30 minutes old. While active, **every** email login steps up.

**What the client sees.** While step-up applies, a right password, a wrong password and an unknown email all
answer `200` with the same body and no session cookie:

```json
{ "stepUp": { "challengeToken": "<opaque>", "maskedEmail": "ru***@example.com",
              "expiresAt": "<ISO, +5 min>", "resendAvailableAt": "<ISO, +30 s>", "devCode": "123456" } }
```

`maskedEmail` masks the address the caller typed. `devCode` appears only where `V1_VERIFICATION_DEV_ECHO` applies
(no real mail transport) and only when the typed address is a test address (see "Dev echo" below) that no admin or
tournament staff account owns — judged on the typed address, so real and decoy challenges alike. A code is mailed **only** when the password
was right; the other two get a decoy challenge that is issued, resent and verified the same way (same scrypt work, same
errors) but can never log in. Nothing in the status, body or timing separates the three cases. The mail is sent off the
request path for the same reason, and a mail failure never changes any response: it is logged and stamped on the challenge
(`sendFailedAt`) for operators, and resend keeps its normal cooldown. When no mail transport is configured (and no echo), every
step-up `login`/`resend` answers the same `503 STEP_UP_UNAVAILABLE`.

`POST /auth/login/step-up/verify` ends exactly like a completed login (session response + cookie).
Failures: `400 STEP_UP_CODE_INVALID`, `410 STEP_UP_EXPIRED` (unknown or used token, code older than 5 minutes, token older than 30 minutes),
`429 STEP_UP_TOO_MANY_ATTEMPTS` (the 5th wrong code, and anything after it until a resend). Suspended and withdrawal-pending accounts get
their usual `403` here, after the code proved ownership.

`POST /auth/login/step-up/resend` issues a new code (attempts reset) while the token is under 30 minutes old, even if the previous
code already expired. Failures: `429 STEP_UP_RESEND_COOLDOWN` (`details.retryAfterSeconds`, 30 s between sends) and
`429 STEP_UP_SEND_LIMIT` (5 issued or resent codes per email per 24 h, decoys included so the cap reveals nothing about the
password; also returned by `login` itself once the cap is hit). The cap check and the send are serialized per email.

Rate limits per IP: `login` 10/min, `verify` 10/min, `resend` 5/min.

In echo environments (`V1_VERIFICATION_DEV_ECHO`), a decoy challenge for such an address carries a random six-digit `devCode` too
(it never verifies), and resend carries no `devCode` for anyone — a challenge keeps only the email hash, so a per-challenge answer
there would reveal whether the password was right.

A successful password reset by email (`POST /auth/recovery/email/reset-password`) clears that email's login failure records, send count
and open step-up challenges, so the owner can sign in with the new password without step-up (unless a spray attack is active). A
failure while clearing is logged and does not undo the reset.

**Records.** `v1_login_attempts` keeps `emailKey` / `ipKey` (HMAC-SHA256 under a key derived from `V1_SESSION_SECRET`,
never the raw values), the result (`success | failed | step_up_issued`) and the time, for 30 days.
`v1_login_step_up_challenges` keeps token and code as hashes, attempt and send counters, and is purged 7 days after expiry.
`v1_security_anomalies` records each spray detection: while the last detection is under 30 minutes old a new detection only refreshes
`lastDetectedAt` and the counts, so one attack produces one anomaly and one Slack alert (outbox `SECURITY_LOGIN_ANOMALY`, delivered by
the worker to the inquiry webhook with a `[보안] 로그인 실패 급증 (alpha|prod)` first line). The admin monitoring hub shows the signal through
`GET /api/v1/admin/monitoring/summary` → `loginAnomalies`.

**Mail delivery failures.** Every failed SES send of a verification, password-reset or step-up mail writes to one outbox event per
UTC hour (`EMAIL_DELIVERY_FAILED`, business key `email-delivery-failed:{windowStart}`): the first failure opens it, available a minute
later so a burst is counted together; later failures in that hour only raise `failureCount` and the per-purpose counts while it is
still waiting (once the worker has claimed the event they are not counted). The windows are fixed UTC hours, so a burst across :00
yields two alerts. The worker posts it to the same inquiry webhook with a `[메일] 인증 메일 발송 실패 (alpha|prod)` first line. The payload and
message hold the window start, counts per purpose (`verify`, `password_reset`, `login_step_up`) and the SES error class name — never a
recipient address or a code. Recording is best effort: if it fails, the caller still gets `503 EMAIL_SEND_FAILED`.

All thresholds live in `LOGIN_SECURITY_POLICY` (`apps/v1_api/src/auth/login-security/login-security.policy.ts`).

`POST /api/v1/auth/dev-session` requires the caller to already be authenticated (`V1AuthGuard`),
which in a non-production environment accepts header-based dev identity
(`x-v1-user-id`/`x-v1-user-email`). It upgrades that header identity into the same signed session
cookie `login()` issues — most seeded personas have no password, so `login()` itself is not usable
to obtain a session for them. In production mode (alpha included) the route answers `404` before any
other guard (`NonProductionGuard`): with a valid cookie it would mint a fresh seven-day cookie, so a stolen
cookie could be kept alive indefinitely.

`GET /api/v1/auth/check-email` and `GET /api/v1/auth/check-nickname` are availability probes (check-nickname: optional auth, see below) (`{ available: boolean }`) used by signup forms; both are rate-limited
(30/min). A missing or empty `email`/`nickname` query is rejected by the query DTO before the
service runs. Nickname must be at least 2 trimmed characters; email must normalize to at least 3
characters. Every rejection is `400 VALIDATION_ERROR`.

`check-nickname` uses `OptionalV1AuthGuard`: an anonymous caller gets the strict answer, an authenticated caller's own current nickname is reported `available: true`, and profiles of deleted accounts are ignored (the same rule as register, defer and complete).

## Account Recovery (Pre-session)

Finding the signup email and resetting a password happen while logged out, so they cannot reuse
`/api/v1/verification/*`, which sits behind `V1AuthGuard`. Phone verification proves current
possession of a number and permits account lookup; it does not prove ownership of an existing
account. A password can only be reset through the separate email proof channel; there is no phone reset endpoint. Phone proof and email proof can each look up available sign-in methods; both prefer an active account and otherwise find the account in withdrawal grace.

| Concern | Contract |
|---|---|
| Rate limit | `phone/verify`, `find-account`, `email/confirm`, `email/find-account` 10/min · `phone/issue`, `email/request`, `email/reset-password` 5/min. Resetting is always at most as wide as looking up, and the paths that send a message are the narrowest. |
| Resend cooldown | 30s per target, enforced per phone number and per email address (`VERIFICATION_RESEND_COOLDOWN`). |
| Daily SMS cap | Every SMS code — `phone/issue` and `/verification/phone/request` alike — counts toward 10 per number and 50 per caller IP per KST day (it resets at midnight KST). Over either cap the request is `429 SMS_DAILY_LIMIT_EXCEEDED`, answered before a new code would replace the one already sent. A send that fails is not counted. Reserved test numbers (`010-0000-xxxx`) count too. |
| Attempt cap | 5 wrong codes per challenge (`VERIFICATION_TOO_MANY_ATTEMPTS`). A correct code still succeeds at the cap, so a resubmit is never blocked by earlier typos. |
| Code TTL | 5 minutes. Proof token TTL 10 minutes. |
| Social-only accounts | Social-only accounts are never given a password. Email reset answers `PASSWORD_LOGIN_UNAVAILABLE` only after email ownership is proven, never at request time; its message and `details.providers` name the account's real sign-in methods (Kakao, Apple, Naver), never Kakao by default. |

### Proof tokens do not cross channels

Both channels sign with the same secret (`V1_SESSION_SECRET` / `V1_JWT_SECRET` / `JWT_SECRET`), so
the payload is what separates them. Signing, expiry, and constant-time comparison live in
`verification/proof-token.ts`; each channel only decides what to sign.

```
phone  signup          {phone}:{exp}                      ← legacy shape, must not change
phone  password_reset  password_reset:{phone}:{exp}
email  password_reset  email:password_reset:{email}:{exp}  ← channel label
email  login link      email_login_link:{account digest}:{email}:{exp}  ← adding an email login; bound to the account
email  change          email_change:{account digest}:{email}:{exp}      ← changing the account email (`PATCH /me/profile`); bound to the account
```

`/auth/phone/verify` takes `purpose` from the caller for compatibility. The email path does not:
the server pins it to `password_reset`; it permits email recovery lookup and email-password reset only, never social identity linking or phone verification.
A missing secret is fail-closed — issuing throws, verifying always rejects.

### Account enumeration

Anyone can try any email address, so `email/request` must not reveal whether it belongs to an
account. It always answers `{ sent: true, expiresAt }` and always writes a challenge row; only a
registered address is actually mailed. Nobody can guess a code that was never sent, so an
unregistered address and a wrong code fail identically (`VERIFICATION_CODE_MISMATCH`). `devCode`
appears only for a registered reserved test address simulated through dev-echo, because otherwise its presence alone
would answer the question — and, like every dev echo, only for a test address that no admin or tournament staff
account owns. When real delivery is not configured, requests for real addresses return the same
`EMAIL_SEND_UNAVAILABLE` regardless of account existence. Expired challenges are swept on
each issue so the table stays short — it grows with addresses tried, not with accounts.

The phone path does not need this: `find-account` answers `ACCOUNT_NOT_FOUND` openly, but only
after the caller has proven the number is theirs.

`email/request` mails the code to an address held by a `withdrawal_pending` account as well as an `active` one, and answers every
address identically. Without that mail a withdrawing member could never prove the mailbox, and so never be told the grace end date.
Password reset still acts on `active` accounts only. For a `withdrawal_pending` holder `email/reset-password` answers
`403 ACCOUNT_WITHDRAWAL_PENDING` with `details: { withdrawalPendingUntil }` instead of `404 ACCOUNT_NOT_FOUND`, so the form can send the member to the
withdrawal guide rather than leave them at a password step that cannot succeed. This is the same mailbox-proof tier as `email/find-account`
(the proof is already verified, so the date is not revealed to anyone who does not hold the mailbox), and unlike the sign-in refusal of the same
code it carries no `withdrawalCancelToken`: the member still has to sign in to cancel. Nothing changes — password, `sessionEpoch`, sockets, login
restrictions — when this refusal is returned.

### Lookup by phone number

`POST /auth/recovery/find-account` answers in two tiers:

| Proof sent | `providers`, `hasPassword`, `withdrawalPending` | `maskedEmail`, `withdrawalPendingUntil` |
|---|---|---|
| SMS proof only (`phone` + `proofToken`) | yes | `null` |
| SMS proof **and** a mailbox proof for the account's own email (`email` + `emailProofToken`, the `proofToken` of `recovery/email/confirm`) | yes | filled (`maskedEmail` keeps its first two characters; the date is `null` for an `active` account or when no withdrawal log exists) |

- The mailbox proof is the one `recovery/email/*` already issues (purpose `password_reset`); the lookup compares the proven address with
  `v1_users.email` of the account holding the number, after normalization.
- A proof for **someone else's** mailbox is not an error: the answer is identical to sending no mailbox proof, so the call says nothing about
  whose mailbox it was. A proof that does not verify (forged, expired, wrong channel, wrong address) is `400 EMAIL_NOT_VERIFIED`; sending only one
  of `email` / `emailProofToken` is `400 VALIDATION_ERROR`.
- `emailProofAvailable` is `true` when the account has an email, so a mailbox proof can succeed for it, and `false` when it has none. It is the
  same on both tiers and never carries the address. The screen offers the mailbox check only when it is `true`; without it an account
  without an email would send its holder through mailbox proofs that can never match.
- Whether an account holds the number is still told only after the SMS proof (`404 ACCOUNT_NOT_FOUND` otherwise).
- `recovery/email/find-account` always carries the second tier, because the mailbox proof is its entry ticket.

### Password rule

Every route that sets a login password — `register`, `link/email/complete` and `recovery/email/reset-password` — validates it with
`IsAccountPassword`: a string of **8 or more characters** (counted as characters, so an emoji is one) that is **not on the common-password
list**. Login (`POST /auth/login`) never applies the rule, so an existing account with a common password still signs in.

- The list (`COMMON_PASSWORDS`) is a few hundred lowercase entries — digit runs, keyboard walks, `YYYY0101` birthdays, common English words and
  service names, and Korean-user habits such as `qwer1234`, `1q2w3e4r` and `qlalfqjsgh` (비밀번호 typed on an English layout). Matching is whole-string and
  case-insensitive; a password that merely contains a listed word passes.
- A request whose only problem is a listed password is `400 PASSWORD_TOO_COMMON` with the message `너무 흔한 비밀번호예요. 다른 비밀번호를 정해 주세요.`
  (`details` still names the field). With anything else also wrong, or a password under 8 characters, it stays `400 VALIDATION_ERROR`.
- The rule lives in `apps/v1_api/src/auth/account-password-rules.ts`. `apps/v1_web/src/lib/account-password-rules.ts` is a byte-for-byte copy
  that the signup, email-link and password-reset forms use for their instant hint, so the hint and the server cannot disagree;
  a web unit test fails when the two files differ. Edit the API file, then copy it over the web one.

## Request DTOs

`UpdateOnboardingPreferencesDto`:

- `sports?: { sportId: uuid; levelId?: uuid | null }[]`, max 20
- `regions?: { regionId: uuid; primary: boolean }[]`, max 20
- `currentStep: "sport" | "level" | "region" | "confirm"`

Browser geolocation is resolved immediately to a supported region through `POST /api/v1/master/regions/resolve-location`. The request must include `locationConsentAccepted: true`; the Web UI discloses the one-time coordinate transmission before each current-location action, rather than presenting location access as a signup consent that is silently persisted. `PATCH /api/v1/onboarding/preferences` accepts only the selected region id and never accepts or persists raw latitude, longitude, accuracy, or capture time. The web onboarding draft likewise keeps only the matched region id/name in session storage. Denying location permission must leave manual region selection available.

## State And Tables

Primary tables:

- `v1_users`
- `v1_auth_identities`
- `v1_user_profiles`
- `v1_user_onboarding_progress`
- `v1_user_sport_preferences`
- `v1_user_regions`
- `v1_user_terms_consents`
- `v1_notification_preferences`
- `v1_verification_tokens` — logged-in verification; requires `user_id`. Every code carries a `purpose` (`V1VerificationPurpose`, default `contact`): `contact` for `/verification/*` (the account's own email or phone), `email_login_link` for [adding an email login](#adding-an-email-login-to-a-social-account), `email_change` for [changing the account email](./users.md#계정-이메일-변경) (`/me/email-change/*`). A code is checked, spent and retired only inside its own purpose.
- `v1_phone_verification_challenges` — pre-session phone OTP, keyed by phone
- `v1_email_verification_challenges` — pre-session email OTP, keyed by email. Separate from
  `v1_verification_tokens` precisely because a row must exist for addresses that belong to no
  account; a `user_id` requirement would make "no such account" observable.
- `v1_login_attempts`, `v1_login_step_up_challenges`, `v1_security_anomalies` — email login step-up (see above)
- `v1_sms_daily_send_counts` — daily SMS cap counts per KST day; the number and the IP are stored only as server-keyed HMACs. Kept 30 days (worker purge).
- `v1_status_change_logs`

Managed terms phase-1 tables:

- `v1_managed_terms_policies`: stable policy identity
- `v1_managed_terms_documents`: immutable published versions, including the current `v1.1` baseline
- `v1_managed_terms_placements`: `signup | tournament_application | footer` placement and `required | optional | display_only` requirement
- `v1_managed_terms_consent_events`: append-only versioned decisions with legacy provenance
- `v1_managed_terms_migration_audits`: migration-time parity counts and boolean distributions

The phase-1 migration is additive. It does not update or delete `v1_terms_documents`, `v1_user_terms_consents`, or any tournament registration agreement column. Existing signup `terms` and `privacy` consent rows are projected into the new event history while retaining their original document relation. Because the historical Web copy cannot be proven identical to the new baseline, migrated events set `versionVerified=false`; an existing `revokedAt` creates a separate `revoked` event. Legacy `marketing` rows remain untouched and are counted as unmapped rather than being falsely attributed to `v1.1`.

The runtime reads the newest published document whose `effectiveAt` is null or has arrived for each active placement. Anonymous callers can read signup, tournament-application, and footer documents. Authenticated signup callers additionally receive `accepted`, `requiresAction`, and `compliance`. `subtitle` is stable display copy; `changeSummary` is shown only when a changed version requires action. A required document with `requiresReconsent=true` is satisfied only by an acceptance of that exact version. If it is false, the latest accepted event for the same stable policy can satisfy the current version. `enforcementAt` delays blocking only for existing users; new signups must always accept the current required documents.

Each item of `GET /terms/current` carries `marketingConsent: boolean` — true only for the signup placement of the policy whose code is `signup_marketing`. That optional item is the marketing (advertising) consent: accepting its current document at email signup (`POST /auth/register`) or social terms (`POST /auth/social-terms`) records a marketing consent in the same transaction (see `PUT /me/marketing-consent` in users.md); leaving it unchecked keeps marketing off. With no published `signup_marketing` document the item does not exist. Admin terms reject a `signup_marketing` signup placement that is not `optional` (`400 MANAGED_TERMS_MARKETING_MUST_BE_OPTIONAL`). Existing members are not asked in renewal: `POST /terms/consents` rejects the marketing document (`400 MARKETING_CONSENT_SETTINGS_ONLY`) and records no decision for it.

`POST /api/v1/terms/consents` verifies the submitted IDs against the current required set before writing append-only `source=web`, `versionVerified=true` events. It never updates legacy consent rows or prior managed events. Stale IDs return `400 TERMS_DOCUMENT_STALE`; an incomplete required set returns `400 TERMS_REQUIRED`; no published required signup terms returns `400 TERMS_NOT_READY`.

### Privacy policy change notice

A privacy policy version published with `requiresReconsent=false` does not block anyone. The privacy policy is a display-only footer document nobody consents to, so members who joined before the current version took effect are asked once to acknowledge the change. `GET /terms/privacy-notice` answers `{ required: true, notice }` when all of these hold: the caller is signup-compliant (`termsCompliance.compliant`), the current footer `privacy_policy` document has `requiresReconsent=false` and an `effectiveAt`, the caller's account `createdAt` is strictly earlier than that `effectiveAt` (joining at or after it means joining under this version), and the caller has not acknowledged it. Otherwise it answers `{ required: false, notice: null }` — also for a member owing a re-consent (the path is reachable during renewal) and while an operator views a member's screen. `notice` is `{ documentId, policyCode, version, title, effectiveAt, changeSummary, items }`; `items` is the plain-language summary prepared for that document in `apps/v1_api/src/terms/policy-notice-items.ts` (`[{ icon, title, body }]`; empty when the version has none, and the client then shows `changeSummary`).

`POST /terms/privacy-notice/acknowledge` stores one `v1_policy_notice_acknowledgements` row per (member, document); a repeat returns the first `acknowledgedAt`. The document must be the current `privacy_policy` notice document, else `409 POLICY_NOTICE_DOCUMENT_STALE`. A member owing a re-consent gets `403 TERMS_RECONSENT_REQUIRED`, operator member-view gets `403 MEMBER_ACCESS_READ_ONLY`; the phone-verification gate lets it through. Acknowledgements are evidence of notice, not consent: the consent judgment never reads them.

Onboarding complete requires the user to have enough sport/level preference data. Defer moves the user to a limited app state and keeps v1 copy honest about incomplete preferences.

## Required Social Signup Step Barrier

`PATCH /api/v1/onboarding/preferences`, `POST /api/v1/onboarding/complete`, and `POST /api/v1/onboarding/defer` reject incomplete social signup before any write or transaction. Other onboarding statuses keep their existing mutation behavior.

| `onboardingStatus` | HTTP status | `details.requiredRoute` |
|---|---|---|
| `social_terms_required` | `409` | `/terms?mode=social` |
| `social_profile_required` | `409` | `/signup/social` |

The error body is:

```json
{
  "code": "ONBOARDING_STEP_REQUIRED",
  "message": "Complete the required signup step before continuing onboarding",
  "details": {
    "requiredRoute": "/terms?mode=social"
  }
}
```

For `social_profile_required`, only `details.requiredRoute` changes to `/signup/social`.

## Signup Flow

Email and social signup requests must submit every current required document ID as `acceptedTermsDocumentIds`. A stale browser view cannot complete signup; the client must reload the current documents and ask for the new requirement.

Email signup must accept required terms and submit `displayName`, an 11-digit `phone`, a real-calendar `birthDate` in `YYYYMMDD` format, and `gender = male | female` before `POST /api/v1/auth/register` creates the account. `displayName` is trimmed and cannot be blank. A successful email signup creates `v1_user_profiles`, sets `onboardingStatus = signup_done`, and sends the client through the signup complete screen before sport onboarding. `profileImageUrl` remains optional and nullable. Email signup still requires `nickname` (`RegisterDto`); only the social completion endpoint dropped it.

`POST /api/v1/auth/register` and `POST /api/v1/auth/social-profile` (the last step of every signup path) also accept an optional `recordConsent: { granted: boolean, policyHash: string }`, the same shape as `PUT /me/record-consent`. When present it is upserted into `V1UserRecordConsent` (`GRANTED`/`REVOKED`) inside the signup transaction. When omitted, signup initializes a missing row to `GRANTED` with `policyHash = v1-public-record-default-2`; an existing row is left unchanged. This marker represents the product default, not explicit user consent. `POST /auth/social-profile/defer` uses the same default inside its signup transaction, including Apple and Kakao. The Web client displays the default-public notice above the signup terms CTA and omits `recordConsent`; the signup form no longer has a separate record switch. Explicit `recordConsent` payloads from older clients remain supported, including `granted:false`.

Migration `20261023120000_default_public_user_records` initializes only missing preferences for active, non-deleted members who have completed signup (including deferred profiles). Existing `GRANTED` and `REVOKED` rows, including their timestamps and policy markers, are preserved. Pending signups, suspended/blocked and withdrawing/deleted accounts are excluded. Missing rows still fail the shared public eligibility gate; the migration and signup write initialize defaults rather than changing reads to treat absence as consent. Real-name visibility, participant-level revocations, identity linkage and game/result visibility gates remain unchanged.

`POST /auth/kakao/token` (native SDK access token, 10/min throttle) fails closed in this order: `KAKAO_APP_ID` unset `400 OAUTH_NOT_CONFIGURED`; `GET /v1/user/access_token_info` whose `app_id` differs from `KAKAO_APP_ID` `401 UNAUTHENTICATED` (before `/v2/user/me` is called); `/v2/user/me` `id` differing from the token-info `id` `401`. Kakao `-401`/`-2` map to `401 UNAUTHENTICATED`; Kakao `-1`, 5xx, timeouts and network failures map to `503 KAKAO_UNAVAILABLE`. The token is never logged. `providerUserKey` is the same Kakao id as the code flow, so existing members sign in to the same account.

Kakao signup starts with `POST /api/v1/auth/kakao` because the provider user key is needed first. The Kakao provider nickname and profile photo are not stored, and Teameet never synthesizes a `k_{providerUserKey}` nickname. A new Kakao user is created as `onboardingStatus = social_terms_required` without a profile. If the user leaves here, admin surfaces should treat the row as `가입 진행 중 · 약관 미동의`.

The current signup privacy disclosure identifies Kakao email, name, mobile number, gender, birth year, and birthday as required account-information consent for Kakao signup. Kakao nickname and profile image are optional; the Kakao nickname is a suggestion, while the Teameet profile nickname is a separate value. Refusing required Kakao information consent prevents completing Kakao signup, while guest browsing remains available. The disclosure version uses `requiresReconsent=false`, so publishing it does not force existing members through a global re-consent gate. Provider consent configuration and business review are managed in the Kakao developer console, separately from this API contract.

When `POST /api/v1/auth/social-terms` succeeds, the API does not create a profile. It sets `onboardingStatus = social_profile_required`, sets `currentStep = signup`, and returns `next.route = /signup/social`. The client must navigate to the returned route. The body must carry `ageConfirmed: true` (the "만 14세 이상이에요" checkbox); a missing or `false` value is `400`, and the confirmation time is stored as `draftJson.ageConfirmedAt`.

`POST /api/v1/auth/social-profile/defer` (only from `social_profile_required`; `social_terms_required` is `400 TERMS_REQUIRED`, any other state `400 VALIDATION_ERROR`, an account older than 24h `401 SOCIAL_SIGNUP_EXPIRED`; after those checks and before any write, a signup that has an active Kakao login row is `409 SOCIAL_PROFILE_DEFER_UNAVAILABLE` and its state and `draftJson` stay unchanged — Kakao's consent screen already marks these items required, so only Apple signups may defer) creates a profile with the automatic nickname and sets `onboardingStatus = social_profile_deferred`. The nickname is a random Korean `adjective + animal + number` value (for example `씩씩한오리너구리4`, at most 20 characters) and is deliberately **not** derived from the Kakao/Apple name. It is picked once at `POST /auth/social-terms` and kept in `draftJson.autoNickname` so the review screen can show it (`GET /auth/me.socialSignupNickname`); defer and `social-profile` reuse it while it is still free and otherwise draw a new one. Every returned nickname was checked against existing profiles (deleted accounts ignored) within a bounded number of attempts (12, widening the number from 1 to 4 digits); when those are exhausted the call fails with `409 NICKNAME_GENERATION_FAILED` and nothing is created. `real_name`, `gender` and `birth_date` stay null. The response normally has no onboarding `next.route`, but the shared session response returns `next.route = /terms?mode=renewal` when the account has outstanding required terms. The client follows mandatory `next` before consuming its original destination.

`social_profile_deferred` is not a pending-signup state: reads and the profile-form endpoints work, the 24h expiry does not apply, and `PATCH /onboarding/preferences`, `/onboarding/defer` and `/onboarding/complete` save their data but never change the status. Writes outside the phone-verification allow-list return `403 ACTIVITY_PROFILE_REQUIRED` with `details.missing` (an ordered subset of `phone`, `basicProfile`, `interestSport`) and `details.next.route` pointing at the first missing item (`/signup/social`, or `/onboarding/sport` when only `interestSport` is missing). A social account whose sport onboarding was skipped (`onboardingStatus = deferred` with an active Kakao/Apple login and no `V1UserSportPreference`) is gated the same way with `missing = ['interestSport']`; email signups and completed accounts are unaffected. Finishing `POST /auth/social-profile` from this state keeps the existing nickname valid and sets `onboardingStatus = deferred` (sport onboarding was skipped), which opens the gate. `PATCH /me/profile` opens the same gate when the saved account has a name, a birth date, a gender and a phone number that is verified (or phone verification is disabled): in that transaction it sets `onboardingStatus = deferred`; with any of those missing the status stays. `PATCH /me/profile` also refuses a save whose name is empty (`400 VALIDATION_FAILED`, `details.field = realName`), including for an account that never had one; the deprecated `displayName` still counts as the name.

`POST /api/v1/auth/social-profile` then requires a trimmed non-blank name, an 11-digit `phone`, a real-calendar `birthDate` in `YYYYMMDD` format, and `gender = male | female`. New clients send the name as `realName`; deprecated `displayName` remains accepted during rolling deployment. The normalized value is written to both `real_name` and the legacy `display_name`. From `social_profile_required` the API then sets `onboardingStatus = signup_done`, sets `currentStep = sport`, and returns the next route; from `social_profile_deferred` it sets `onboardingStatus = deferred`. Its shared session response may still return `next.route = /terms?mode=renewal` for outstanding required terms; otherwise it has no onboarding `next` and the client returns to its safe original destination. `profileImageUrl` remains optional and nullable.

`social_terms_required` and `social_profile_required` are authenticated-but-restricted states. They are not guest sessions. The web gate always resumes the exact required route, and API guards reject unrelated protected or optional-auth requests with `403 SIGNUP_INCOMPLETE` and `details.next.route`. The only common authenticated exceptions are `GET /auth/me` and `POST /auth/logout`; each pending state additionally allows only its own completion endpoint.

A pending signup saves a phone number before it is finished — Kakao's number at creation, a typed one when its SMS code is confirmed — and `v1_users.phone` is unique. The number is released (`phone` and `phoneVerifiedAt` set to null) when the pending signup is reset after the 24h expiry (a login that finds it expired, or `social-terms`/`social-profile`/`social-profile/defer` answering `401 SOCIAL_SIGNUP_EXPIRED`) and when it signs out through `POST /auth/logout` ("가입 그만두기"). Only an empty signup on `social_terms_required` or `social_profile_required` is touched, by the same test the account merge uses (single login, no password, no operator role, no activity); `social_profile_deferred` accounts keep their number. Each release writes a `v1_status_change_logs` row (`target_type=user_phone`, `signup` → `released`, reason `abandoned_signup` for logout, `expired_signup` for the reset, or `expired_signup_lazy` for the release described in [A number held by an abandoned social signup](#a-number-held-by-an-abandoned-social-signup); the actor is the user for logout and the system for the other two). Logout never fails because of it: a release error is logged as a warning and the session cookie is still cleared. A signup that is simply abandoned without returning or signing out still holds its number until it comes back, or until someone proves the number (see [A number held by an abandoned social signup](#a-number-held-by-an-abandoned-social-signup)) once its 24h window has run out, or an operator releases it.

### Kakao contact confirmation and automatic account linking

Kakao contacts are fetched by the API from `/v2/user/me`; login requests never accept client-supplied contact assertions. A valid/verified Kakao email and a normalized domestic Kakao phone are saved as confirmed contacts on new signup without email/SMS OTP. Existing Kakao identities can confirm an identical stored contact on subsequent login; a different service contact is not overwritten. This is provider contact confirmation, not telecom identity verification or CI certification.

For an unlinked Kakao identity, automatic linking requires a valid, provider-verified email matching an already verified service email. A phone match alone, including a provider-confirmed phone, returns `409 SOCIAL_LINK_REQUIRES_ACCOUNT_PROOF`; present possession of a reassigned number does not prove ownership of the earlier account. Both contacts must remain consistent when supplied: contacts belonging to different members or disagreeing with the candidate's stored contacts return `409 SOCIAL_LINK_CONTACT_CONFLICT`. The transaction locks and rechecks the same email ownership before attaching the identity; the existing user ID, memberships, profile and history remain intact. Established Kakao identities remain the primary key for subsequent login and do not require re-linking.

Automatic linking (a new Kakao identity as above, or a new Apple identity whose Apple-verified email equals an already verified service email) follows the same rules as the signed-in links. They are checked in the link's own transaction, after the guarded update that locks the account row: an account with an operator role (`V1AdminUser` not revoked, so a suspended grant counts) is not linked and the sign-in answers `403 SOCIAL_LINK_ADMIN_FORBIDDEN`; an account that already holds an active identity of that provider is not given a second one and the sign-in answers `409 SOCIAL_LINK_PROVIDER_EXISTS`. The operator refusal comes only after the email proof matched, so a phone-only match never reveals who holds the account. A link that goes through writes a `v1_status_change_logs` row (`auth_identity`, `unlinked` → `linked`, reason `kakao_verified_contact:email` or `apple_verified_email`) and the owner's `social_identity_linked` notification, stored with the link and pushed after commit, as an explicit link does.

`GET /auth/me.socialSignupCanDefer` (boolean, always present) is true only while `onboardingStatus = social_profile_required` and the account has no active Kakao login row; the web shows the profile-step skip button only when it is true, and `POST /auth/social-profile/defer` applies the same rule. It never reads `draftJson`. `GET /auth/me.socialSignupPrefill` includes nullable `name`, `phone`, `gender`, and `birthDate` during pending/deferred profile completion. `birthDate` combines complete `birthyear` and `birthday` only when `birthday_type = SOLAR`; lunar, incomplete or invalid dates require manual input and the existing 14+ gate applies. An unchanged server-stored Kakao phone skips OTP at profile completion and records `kakao_provided_phone` in the status audit log. An edited number or an Apple signup does not inherit that exception. The UI omits the OTP card for the Kakao number. The provider values behind `socialSignupPrefill` (`draftJson.kakaoName`, `kakaoPhone`, `kakaoGender`, `kakaoBirthDate`, `appleName`) are removed in the same transaction that completes `POST /auth/social-profile`, for a deferred account when it finishes the profile; other `draftJson` keys stay.

### Linking a social login while signed in

`POST /auth/link/kakao` and `POST /auth/link/apple` attach a Kakao or Apple login to the account the caller is signed in as. Ownership of the account is proven by the session (the caller signed in with that account's own login method); ownership of the provider identity is proven by the provider token, verified by the same code as the login endpoints (Kakao `app_id` check or code exchange, Apple signature/audience/nonce). A phone number or an email address takes no part, so neither can be used to take over an account.

- **Guards**: `V1AuthGuard`. An account with an operator role (`V1AdminUser` not revoked) gets `403 SOCIAL_LINK_ADMIN_FORBIDDEN`. An account whose withdrawal is pending has no session and is refused (`403 PERMISSION_DENIED`); it is also never treated as an abandoned signup to move a login off. After the person cancels the withdrawal (`POST /auth/withdrawal/cancel`) the new session can spend a link token as usual. A caller still in social signup (`social_terms_required`, `social_profile_required`) gets `403 SIGNUP_INCOMPLETE` from the guard; a caller who skipped the profile step (`social_profile_deferred`) gets the same code from the service with `details.next.route=/signup/social`. Rate limit 10/min.
- **Recent login**: a cookie session issued more than 30 minutes ago gets `403 RECENT_LOGIN_REQUIRED` with `details: { maxAgeSeconds: 1800 }`, before any provider call. A request with no session age (non-production header identities only) skips the check outside production and is refused in production.
- **Success** is `200` with `{ provider, alreadyLinked, mergedPendingAccount, authProviders }`. `alreadyLinked` is the idempotent repeat (same provider identity already on this account): nothing is written and no notification is sent. `authProviders` lists the account's active login methods after the call.
- **Abandoned signup**: if the provider identity sits on an account that never finished signup — onboarding status `social_terms_required`, `social_profile_required` or `social_profile_deferred`, active, no operator role, no password, that identity as its only active login, and no activity (no team membership or ownership, match or team-match participation or application, tournament registration, player entry or staff assignment, chat participation or message, review) — the identity row moves to the caller and `mergedPendingAccount` is `true`. That account is retired the way an operator deletion retires one (status `deleted`; email, phone, nickname and provider keys replaced by placeholders so the unique values are free again; push devices, regions, preferences, search history and verification tokens removed), and its inquiries, upload assets and waiting team invitations are handed to the caller (an invitation to a team the caller is already in, already invited to, or invited from is cancelled instead of duplicated). All in one transaction; the retire step is a guarded update, so an account that finished signup in the meantime is refused.
- **Concurrency**: the call locks the caller's row (`FOR UPDATE`, re-checking active and not deleted) and takes two advisory locks (caller + provider, then the external identity), so two accounts cannot claim the same identity and this call never gives one account two identities of one provider. Every path is also bound by the database: the partial unique index `v1_auth_identities_user_provider_active_key` on `(user_id, provider) WHERE status = 'active'` rejects a second active identity of one provider on an account, while unlinked rows are history and stay unrestricted. The loser gets the ordinary `409` below.
- **Records**: a `v1_status_change_logs` row (`auth_identity`, `unlinked`/`pending_social_account` → `linked`, reason `account_link:<provider>` plus `;merged_pending_user` when an account was retired, or `;restored_identity` when the caller's own removed login came back; a second `user` row records the retired account) and a `social_identity_linked` in-app notification. It is a security notice: it ignores notification settings and its inbox row is written in the link's own transaction; the push is sent after commit and never fails the link.

Errors: `401 UNAUTHENTICATED`; `403 RECENT_LOGIN_REQUIRED`; `403 SIGNUP_INCOMPLETE`; `403 PERMISSION_DENIED` (caller not active); `409 SOCIAL_LINK_PROVIDER_EXISTS` (the account already has a *different* Kakao/Apple identity); `409 SOCIAL_LINK_PROVIDER_IN_USE` (the identity belongs to another account that is in real use, or lost a race); `400 VALIDATION_ERROR` (Kakao body mixes both forms), `400 SOCIAL_LINK_TOKEN_INVALID` and `409 SOCIAL_LINK_TOKEN_ACCOUNT_MISMATCH` (`link/pending` only); and the login endpoints' token errors (`400 OAUTH_NOT_CONFIGURED`, `401 UNAUTHENTICATED`, `503` when the provider is unreachable).

### Sign in, then link

A social login or signup that collides with an existing account cannot be settled by proving a phone number or an email. These `409` responses carry `details: { next: 'sign_in_then_link', provider: 'kakao' | 'apple', linkToken, linkTokenExpiresInSeconds: 1800 }` and a message that tells the person that signing in to the original account links the provider by itself:

- `/auth/kakao`, `/auth/kakao/token`, `/auth/apple`: `SOCIAL_LINK_REQUIRES_VERIFIED_EMAIL`, `SOCIAL_LINK_CONTACT_CONFLICT`, `SOCIAL_LINK_REQUIRES_ACCOUNT_PROOF`. The token carries the identity the server just verified with the provider (provider, provider user key, and the provider-verified email if any). No account holds that identity yet.
  When the account the provider's contact points at is a `withdrawal_pending` one, the answer is `409 SOCIAL_LINK_REQUIRES_ACCOUNT_PROOF` with the same token plus `details.withdrawalPendingUntil` (ISO instant, `null` when no request log exists) instead of a bare `403 ACCOUNT_WITHDRAWAL_PENDING`: the person signs in to that account, cancels the withdrawal (`POST /auth/withdrawal/cancel`), and the new session spends the token. The key appears only when the match rests on a contact the provider vouches for (Kakao's verified email or Kakao-supplied phone, Apple's verified email). A matching number counts on purpose: a first-time Kakao login is the start of a signup, Kakao's number is possession proof like our SMS code, and the signup screen shows the same end date after a number verification. A contact that disagrees with the stored one (including one that changed under the lock) answers `SOCIAL_LINK_CONTACT_CONFLICT` and an unverified provider email `SOCIAL_LINK_REQUIRES_VERIFIED_EMAIL`, both without the key. `suspended`/`blocked` holders stay `403 PERMISSION_DENIED`. A login whose own provider identity is on a withdrawal-pending account still gets the `403` (with `withdrawalCancelToken` once the provider token was verified for that identity).
- `PHONE_CONFLICT` for a social account whose signup is unfinished (`social_profile_required`, `social_profile_deferred`) — `provider` is that account's own provider. It is answered only **after the number is proven**: `/verification/phone/request` sends the code even when another account holds the number (cooldown and 24-hour quota unchanged) and says nothing about the holder; `/verification/phone/confirm` answers `409` with the token once the code is right. `/auth/social-profile` checks a typed number's SMS proof first (`400 PHONE_NOT_VERIFIED`) and only then says anything about its holder, with the token; the number Kakao itself handed over counts as proven, and with SMS proof switched off a typed number gets the same advice **without** `linkToken`. The token carries that signup's login. A finished account asking to change its number still gets the plain `409` at `request`, without `details`.

**Who may spend the token.** It is a bearer value, so it is bound to the accounts it was issued for: the member(s) the rejected login collided with (email owner and/or phone owner; both when they differ) or the owner of the number. The token holds only keyed digests of those account ids (and of the signup's id), never the ids. `POST /auth/link/pending` refuses a session of any other account with `409 SOCIAL_LINK_TOKEN_ACCOUNT_MISMATCH` and does not say which account was meant; the person can still link from settings (`link/kakao`, `link/apple`), which verify the provider token on the spot and have no target restriction.

After the person signs in to the original account (email, or the other social login), the client posts the token to `POST /auth/link/pending`. It runs the same link as `link/kakao` — create the identity, or move it off an abandoned signup and retire that signup, with the same `409 SOCIAL_LINK_PROVIDER_IN_USE` / `SOCIAL_LINK_PROVIDER_EXISTS`, `403 RECENT_LOGIN_REQUIRED` and `403 SIGNUP_INCOMPLETE` — without asking the provider again, because the token is the proof. A token that came from a number conflict only moves the login while it still sits on that same unfinished signup: if the signup has become a real account, or the login is on another account, the answer is `409 SOCIAL_LINK_PROVIDER_IN_USE`; if the login no longer exists, `400 SOCIAL_LINK_TOKEN_INVALID`.

The token is stateless and signed with the session secret (`verification/proof-token.ts`, purpose `social_link_pending`, 30 minutes — the phone and email proofs keep their 10); a phone or email proof is not accepted as a link token, nor the other way round. Because a `409` body is stored in `v1_error_logs.response_body` indefinitely, `linkToken` is a masked key (`common/logging/mask-sensitive.ts`).

The phone-only `/auth/social-link` and `/auth/social-link/preview` endpoints (they always answered `409`) and the `social_link` OTP purpose are removed.

### Adding an email login to a social account

The reverse of linking a social login: a Kakao/Apple account adds email + password sign-in. One person keeps one account that signs in with Kakao, Apple or email. A new login method is attached only to an account the person is signed in to; a phone number alone never proves ownership of an account (a reassigned number would hand it to a stranger), and an email address only proves the mailbox, not the account. Three steps, all `V1AuthGuard`, all `200`:

1. `POST /auth/link/email/request { email }` — mails a 6-digit code to the address (normalized with `normalizeEmail`: trimmed, lower-cased), in a mail of its own ("로그인 이메일 연결 인증번호"). Response `{ sent: true, maskedTarget, expiresInSeconds: 300, resendAvailableInSeconds: 30 }` (`devCode` too where dev-echo allows, test addresses only). Rate limit 5/min. When the address cannot receive mail and cannot use the reserved test-address path, the server answers `503 EMAIL_SEND_UNAVAILABLE` instead of `sent: true`, after refusals that do not depend on mail (stale session, guards, address in use).
2. `POST /auth/link/email/verify { code }` — checks the caller's newest pending code, spends it and returns `{ emailLinkToken, expiresInSeconds: 600 }`. Rate limit 10/min.
3. `POST /auth/link/email/complete { emailLinkToken, password, passwordConfirm }` — sets the password and attaches the login. Response `{ linked: true, email }`. Rate limit 10/min. The password rule is signup's (`IsAccountPassword`, see [Password rule](#password-rule): 8 or more characters, not a common password — `400 PASSWORD_TOO_COMMON`); `passwordConfirm` must equal it (`400 VALIDATION_ERROR`, `details` names `passwordConfirm`). The address is not in the body: it is the one the token vouches for.

- **Guards** (shared with the social links, `auth/link-caller-guards.ts`): an operator account gets `403 SOCIAL_LINK_ADMIN_FORBIDDEN`; a caller who is not active gets `403 PERMISSION_DENIED`; a social signup that has not finished, including a deferred profile, gets `403 SIGNUP_INCOMPLETE`. `request` and `complete` both check them (in `complete`, inside the transaction on the locked row).
- **Recent login**: only `request` checks it — a cookie session issued more than 30 minutes ago gets `403 RECENT_LOGIN_REQUIRED` (`details: { maxAgeSeconds: 1800 }`) before anything is read or mailed. `verify` and `complete` do not re-check, and that is safe because of the purpose binding below: `verify` accepts only a code that `request` created, so a session past the limit has no other way to obtain one (`/verification/email/request` does not look at the session age and can mail the account's own email — its codes are `contact` and `verify` refuses them). The 10 minutes of the `emailLinkToken` then bound the window for the write.
- **Conflicts**: `409 SOCIAL_LINK_PROVIDER_EXISTS` when the account already has an active email login. `409 EMAIL_CONFLICT` ("이미 다른 계정에서 쓰는 이메일이에요.") when any other user holds the address as `v1_users.email` or as an email login key; nothing else about that account is said. The address the account itself carries as a contact email is allowed. `request` checks this before mailing; `complete` checks it again inside the transaction.
- **Codes**: the same machinery and error codes as `/verification/*` — 5 minutes TTL, 5 attempts (`400 VERIFICATION_CODE_MISMATCH`, `400 VERIFICATION_TOO_MANY_ATTEMPTS`), an expired or missing code is `400 VERIFICATION_NO_PENDING`, resend cooldown 30 s per address (`400 VERIFICATION_RESEND_COOLDOWN`), and the 24-hour send quota of 5 per address and 10 per account (`429 VERIFICATION_SEND_QUOTA_EXCEEDED`); cooldown and quota count every mail sent to the address or by the account, whatever the code is for. A mail that could not be sent (`503 EMAIL_SEND_FAILED`) leaves no code behind, so the person can ask again at once.
- **Purpose binding**: link codes are stored with `purpose = email_login_link`, the account-contact codes of `/verification/*` with `purpose = contact` (column default; older writers get it too). Reading, spending and retiring are scoped to one purpose: `verify` refuses a code from `/verification/email/request` (`400 VERIFICATION_NO_PENDING`), `/verification/email/confirm` refuses a link code, and asking for one kind of code does not retire a pending code of the other. Asking again retires only the earlier code of the same purpose.
- **`emailLinkToken`**: stateless, signed with the session secret (`auth/email-link-token.ts`, `verification/proof-token.ts`), 10 minutes, bound to the account (as a keyed digest, never the id) and the address. A token of another account, an altered address, an expired or any other proof token is `400 EMAIL_LINK_TOKEN_INVALID`. It is a masked key in error logs (`common/logging/mask-sensitive.ts`).
- **`complete` writes, in one transaction** (caller row locked `FOR UPDATE`, advisory locks caller then address): an email identity as signup creates it (provider `email`, `providerUserKey` and `email` = the normalized address, scrypt `passwordHash`, active) — or, when the account removed its email login earlier ([Removing a login method](#removing-a-login-method-and-signing-out-other-devices)), that row brought back with the new address and password; `v1_users.email` = the address and `emailVerifiedAt` = now (the address becomes the account email and replaces a contact email); a `v1_status_change_logs` row (`auth_identity`, `unlinked` → `linked`, reason `email_login_added`); and the owner's `social_identity_linked` security notice ("이메일·비밀번호 로그인이 연결됐어요. 본인이 아니라면 고객센터로 문의해 주세요.", same type, targetType `system`, deep link `/my/settings` as a social link — it ignores notification settings and its inbox row is stored with the link or not at all; the push is sent after commit and never fails the link). A unique-index violation (`P2002`, e.g. a signup took the address a moment ago) is `409 EMAIL_CONFLICT`. Two accounts completing the same address at once: one succeeds, the other gets `EMAIL_CONFLICT`.
- **Afterwards**, with no other change: `POST /auth/login` works with the address and password; `POST /auth/recovery/email/*` resets that password (the address is now `v1_users.email` with an email identity); `POST /auth/recovery/find-account` lists `email` among `providers` with `hasPassword: true`.

Errors: `401 UNAUTHENTICATED`; `403 RECENT_LOGIN_REQUIRED` (request); `403 SIGNUP_INCOMPLETE`; `403 PERMISSION_DENIED`; `403 SOCIAL_LINK_ADMIN_FORBIDDEN`; `409 SOCIAL_LINK_PROVIDER_EXISTS`; `409 EMAIL_CONFLICT`; `400 VALIDATION_ERROR` (address, 6-digit code, token length, password pair); `400 VERIFICATION_NO_PENDING` / `VERIFICATION_CODE_MISMATCH` / `VERIFICATION_TOO_MANY_ATTEMPTS` / `VERIFICATION_RESEND_COOLDOWN` (request, verify); `429 VERIFICATION_SEND_QUOTA_EXCEEDED` (request); `409 ALREADY_PROCESSED` (a code spent by a parallel call); `400 EMAIL_LINK_TOKEN_INVALID` (complete); `503 EMAIL_SEND_FAILED` (a mail that failed to send); `503 EMAIL_SEND_UNAVAILABLE` (request: the server cannot deliver mail at all).

`GET /api/v1/auth/me` includes account login metadata under `user`: `authProvider`, `authProviders`, and `hasPassword`. Clients must use `hasPassword` to decide whether email/password account controls are applicable. `user.canLinkLoginMethods` reflects the same account, admin, and unfinished-signup restrictions as the server link guards. A false value means no new login method can be added. Existing methods remain usable. `user.canLinkAfterSignup` reports whether adding a login method would be allowed after completing the pending signup; it does not permit early linking. The server remains authoritative and can reject a request if account status changes.

Kakao and Apple signup do not require email/password setup. `user.signupEmailLoginRequired` remains in responses as a compatibility field and is always false; `GET /auth/me` also clears any old true value left by the previous Alpha release. The database column remains for safe rolling deployment and rollback compatibility. No email identity is created unless a member explicitly completes the separate email-login link flow. A deferred social profile must complete the profile before adding any login method.

`GET /api/v1/auth/me` and every successful session response (`login`, `login/step-up/verify`, social sign-in, `register`) also carry `analyticsUserId`: `string | null`, the value the web hands to Google Analytics 4 as `user_id`. It is the hex HMAC-SHA256 of the member id under `GA_USER_ID_SECRET` (`auth/analytics-user-id.ts`), 64 characters, stable per member and different across members; the member id, email and phone are never sent to GA. It is `null` unless `GA_USER_ID_ENABLED` is exactly `true` (case and surrounding spaces ignored) **and** `GA_USER_ID_SECRET` is at least 32 characters, and it is always `null` while an operator views the member through member access, so that browsing is not attributed to the member. The key is separate from `V1_SESSION_SECRET`; changing it re-keys every member in GA. Deployments keep the switch off until the privacy policy lists the identifier (`docs/ops/ga-user-id-setup.md`). Clients treat a missing key (an older cached response) as `null`.

`GET /api/v1/auth/me` also carries `memberAccess`: `boolean`, true only while the request is an operator's member view that the member-access guard authorized (session responses always carry `false`). The member-access cookie is httpOnly, so the web uses this to show the return-to-admin banner when its local marker is missing; access itself is still decided by the guard on every request.

`GET /api/v1/auth/me` and successful session responses also include `termsCompliance`. After the configured enforcement time, a completed existing user with pending required documents receives `403 TERMS_RECONSENT_REQUIRED` from other protected APIs, with pending document IDs and `next.route=/terms?mode=renewal`. Email login follows that route immediately and preserves a safe original redirect. The global gate does not race the login callback, and the renewal screen has no back action and prevents browser-history bypass until compliance succeeds. The guard keeps `/auth/me`, `/auth/logout`, `/terms/current`, `/terms/consents` and `GET /terms/privacy-notice` reachable so the user can inspect and complete the requirement. Previously satisfied items remain checked and disabled; only newly required IDs are posted.

### Verifying the signed-in account's email

An email signup never proves its address, so `v1_users.email_verified_at` stays empty until the owner confirms a mailed code. The web asks for it from a banner on the My tab and a signed-in step page (`/my/email-verify`); both use the two `/verification/email/*` routes (`V1AuthGuard`, no recent-login requirement).

- `POST /verification/email/request` — mails a 6-digit code to the account's own `v1_users.email` (the "verify" mail, `purpose = contact`). No body. `{ sent: false, alreadyVerified: true }` when the address is already proven: no code is created.
  - Refusals, in the order they are checked: `400 EMAIL_REQUIRED` (the account has no email); `503 EMAIL_SEND_UNAVAILABLE` (this address cannot be reached: no mail delivery configured, and dev echo only covers test addresses — answered before any code exists, the same as the other email-code routes); `400 VERIFICATION_RESEND_COOLDOWN` (30 s per address, counted across every purpose, and checked again under the send lock so two simultaneous requests cannot both send); `429 VERIFICATION_SEND_QUOTA_EXCEEDED` (5 per address and 10 per account per 24 hours). A provider failure is `503 EMAIL_SEND_FAILED` and removes the code just created, so retrying is not held back by the cooldown. Rate limit 5/min per IP.
- `POST /verification/email/confirm { code }` — checks the newest pending `contact` code (5 minutes TTL, 5 attempts: `400 VERIFICATION_CODE_MISMATCH`, `400 VERIFICATION_TOO_MANY_ATTEMPTS`; an expired or missing code is `400 VERIFICATION_NO_PENDING`). It sets `email_verified_at` only while `v1_users.email` still equals the address the code was mailed to (`400 VERIFICATION_TARGET_CHANGED` otherwise) and keeps the email login's key in step. `409 EMAIL_CONFLICT` when another account has taken the address in the meantime.
- Effects: `GET /auth/me` reports `verification.emailVerified: true`; a Kakao or Apple login whose provider-verified email equals this address links to the account instead of answering `409 SOCIAL_LINK_REQUIRES_VERIFIED_EMAIL` ([Sign in, then link](#sign-in-then-link)).
- The My tab banner is shown only for `accountStatus = active`, an `email` login with a password (`user.authProviders` / `user.hasPassword`), `verification.emailVerified = false` and a finished required signup.

### Removing a login method and signing out other devices

Two routes narrow who can act as the signed-in account. Both are `V1AuthGuard`, answer `200`, and bump `v1_users.session_epoch`, which revokes every cookie issued before ([Session Model](#session-model)). The caller's own device stays signed in: the response re-signs its cookie under the new epoch (`Set-Cookie: teameet_v1_session`) and **keeps the cookie's original issue time**, so neither the 30-minute recent-login window nor the 7-day lifetime restarts — only a real sign-in does that. A request without a cookie session (non-production header identity) gets no cookie. Both lock the caller's row (`FOR UPDATE`) and compare the cookie's epoch with the stored one inside the transaction, so a request another bump has already revoked is `401 UNAUTHENTICATED` and cannot turn its stale cookie into a fresh one. Once the request has committed, every open realtime socket of the account is closed (`RealtimeGateway.forceDisconnectUser`, as a password reset does), because a socket checks the session only at its handshake. The web client reconnects on its own after that close: this device's handshake carries the re-signed cookie and succeeds, any other device's carries a revoked epoch and is refused (`SOCKET_AUTH_FAILED`). A failure to close the sockets is logged and does not fail the request.

- `POST /auth/identities/unlink { provider }` — `provider` is `kakao`, `apple`, `email` or `naver` (anything else, or any extra field, is `400 VALIDATION_ERROR`). Rate limit 10/min. Response `{ provider, authProviders }`, the account's login methods after the removal.
  - **Guards** (the link guards of `auth/link-caller-guards.ts`, run in the transaction on the locked row): a cookie session older than 30 minutes is `403 RECENT_LOGIN_REQUIRED` (`details: { maxAgeSeconds: 1800 }`, checked before the database is read); an operator account `403 SOCIAL_LINK_ADMIN_FORBIDDEN`; a caller who is not active `403 PERMISSION_DENIED`; an unfinished social signup `403 SIGNUP_INCOMPLETE`. No active login of that provider (never linked, or already removed) is `404 LOGIN_METHOD_NOT_FOUND`. If no other usable login would remain it is `409 LAST_LOGIN_METHOD`. Usable means Kakao, Apple, or an email login that has a password: a Naver login (no sign-in route exists) and an email login without a password do not count. Because a Naver login never counted, removing it is never refused with `LAST_LOGIN_METHOD`, even when it is the account's only identity.
  - **Writes, in one transaction**: the identity becomes `status = unlinked` with `unlinked_at`. A Kakao or Apple row **keeps its `providerUserKey`**, so that external account stays reserved for this account (it cannot sign in, sign up or be linked elsewhere until this account links it again or is deleted). An email row is released: `password_hash` and `email` are cleared and `providerUserKey` becomes `deleted:<userId>:<identityId>` (the address is not an external identity to reserve); `v1_users.email` stays as the account's contact email. A Naver row is released the same way minus the password (`email` cleared, `providerUserKey` becomes `deleted:<userId>:<identityId>`): no route can link Naver again, so nothing is reserved. Removing Naver calls no external service. `session_epoch` + 1. A `v1_status_change_logs` row (`auth_identity`, `linked` → `unlinked`, reason `login_method_removed`). A `social_identity_unlinked` security notice ("{카카오|Apple|이메일·비밀번호|네이버} 로그인이 해제됐어요. 다른 기기는 로그아웃됐어요. …", targetType `system`, deep link `/my/settings`; it ignores notification settings, is stored with the removal or not at all, and is pushed after commit). Removing Apple also revokes the stored Sign in with Apple grant after commit (a failure is logged and leaves the sealed token on the row, where account deletion revokes it). Removing Kakao also asks Kakao to unlink the member from the app (`POST https://kapi.kakao.com/v1/user/unlink`, one call per Kakao login row, after commit and without waiting): whatever Kakao answers, the removal and its response are unchanged, and nothing is requested when `KAKAO_ADMIN_KEY` is empty (a warning is logged instead). Kakao answering that the member is not connected (`-101`) or the account is dormant or gone (`-103`) counts as done; any other 4xx (`refused`) or a 5xx, timeout or network error (`failed`) leaves one `v1_status_change_logs` row (`auth_identity`, `toStatus = provider_unlink_failed`, reason `login_method_removed:<result>`) and is not retried. The member is shown Kakao's consent screen again the next time they link Kakao.
  - **Linking again**: the caller linking the same external account (`POST /auth/link/kakao|apple|pending`) or adding an email login again (`POST /auth/link/email/complete`) brings the removed row back to `active` (`unlinked_at` cleared) instead of inserting one the unique index would refuse; the status log reason gets `;restored_identity` for a social row, and the re-link notice gets its own `businessKey` (`…:<ms>`) since the row id repeats. A removed Kakao/Apple row held by another account stays `409 SOCIAL_LINK_PROVIDER_IN_USE`. Signing in with a removed Kakao/Apple login is refused with `403 LOGIN_METHOD_UNLINKED` (the client tells the person to sign in the original way and link it again under 로그인 방법) and does not link itself back; a blocked identity or a suspended account is still `403 PERMISSION_DENIED`.
- `POST /auth/sessions/revoke-others` — no body, no recent-login requirement (it only narrows who can act as the account), open to an operator's own account. Rate limit 5/min. Response `{ revoked: true }`. Writes `session_epoch` + 1 and a `v1_status_change_logs` row (`user_session`, `active` → `revoked`, reason `sessions_revoked`); no notification.

Errors: `401 UNAUTHENTICATED` (no session, or the cookie's epoch was already revoked); `403 RECENT_LOGIN_REQUIRED` / `SOCIAL_LINK_ADMIN_FORBIDDEN` / `PERMISSION_DENIED` / `SIGNUP_INCOMPLETE` (unlink); `404 LOGIN_METHOD_NOT_FOUND` (unlink); `409 LAST_LOGIN_METHOD` (unlink); `400 VALIDATION_ERROR` (unlink body).

## Naver — no endpoint

`V1AuthProvider` enum retains a `naver` value, but no route or service code signs in or links it (the
controller has only `kakao` and `apple`). The login screen's Naver button stays disabled ("준비
중") for that reason. An account that still holds an old Naver identity can remove it with
`POST /auth/identities/unlink { provider: "naver" }` ([Removing a login method](#removing-a-login-method-and-signing-out-other-devices)).

## Android Play readiness — age gate (2026-09-19)

Email registration and social profile completion reject valid calendar birthdays younger than 14 years,
including future dates, with HTTP 400 `SIGNUP_AGE_RESTRICTED`. Age uses UTC calendar dates and the birthday
must have occurred. A February 29 birthday reaches the boundary on March 1 in a non-leap year. Invalid
calendar dates retain the validation error contract. Frontend email/social forms share the same rule;
client controls do not replace server enforcement. No signup payload fields were added.

## Pending From Frozen Contract

These APIs are frozen in `docs/reference/sm-new-api-v1-contract-checklist.md` but not implemented in `apps/v1_api` yet:

- `POST /api/v1/auth/oauth/:provider/callback`
- `POST /api/v1/auth/email/login` — superseded by the implemented `POST /api/v1/auth/login`, which
  uses the `/api/v1` prefix directly rather than the frozen checklist's path.
- `POST /api/v1/auth/signup` — superseded by the implemented `POST /api/v1/auth/register`.

Frontend auth/session work must not assume old app auth storage is shared with v1.

### Dev echo

`devCode` exists so local runs, CI and alpha can finish code flows without sending to reserved test addresses.
Wherever it appears (`phone/issue`, `recovery/email/request`, `me/verification/*` requests, step-up `login`),
`V1_VERIFICATION_DEV_ECHO=true` must be set, the target must be a reserved domain
(`.test`, `example.com`/`.net`/`.org`) or the unassigned `010-0000-xxxx` block, and neither the caller nor the address
owner may be an active admin or live tournament staff member. These reserved test addresses are simulated even when
an actual sender is configured; no code is logged or sent to the provider. Real addresses never receive `devCode`,
and a missing real sender returns `EMAIL_SEND_UNAVAILABLE` or `SMS_NOT_CONFIGURED` instead of pretending to send.
The rule lives in `VerificationDispatcherService.mayEchoCode` and `send`.
