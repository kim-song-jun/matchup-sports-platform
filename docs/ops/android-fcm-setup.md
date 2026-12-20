# Android + FCM Setup

## Environment boundary

| Environment | Android application ID | Web origin | Server environment |
|---|---|---|---|
| Alpha | `kr.co.teameet.alpha` | `https://alpha.teameet.co.kr` | `V1_PUSH_ENVIRONMENT=alpha` |
| Production | `kr.co.teameet` | `https://teameet.co.kr` | `V1_PUSH_ENVIRONMENT=production` |

Alpha and production must be separate Firebase projects. Do not register both application IDs in one project and do not reuse a service account between them.

## Firebase Console

For each environment:

1. Create or select the environment-specific Firebase project.
2. Add an Android app using the exact application ID in the table.
3. Record the public project ID, app ID, Web API key, and sender ID.
4. Create a server service account key for the v1 API. Never commit the JSON file or put it in an Android build.

The Alpha Firebase project ID must contain an `alpha` segment (for example,
`teameet-alpha`). The API also verifies that the service-account email belongs to the configured
project. Production rejects an Alpha project ID. These checks fail startup/build instead of
silently crossing environment boundaries.

The Android app initializes Firebase from public build identifiers, so `google-services.json` is intentionally not committed.

## GitHub variables for the Alpha APK

Add these repository variables under Settings → Secrets and variables → Actions → Variables:

- `ANDROID_ALPHA_FIREBASE_PROJECT_ID`
- `ANDROID_ALPHA_FIREBASE_APP_ID`
- `ANDROID_ALPHA_FIREBASE_API_KEY`
- `ANDROID_ALPHA_FIREBASE_SENDER_ID`

`.github/workflows/android-alpha.yml` uses them to build `app-alpha-debug.apk`. On pull requests,
missing values permit compile/unit checks but suppress APK upload so an FCM-disabled artifact is
not presented as test-ready. On `dev` pushes and manual dispatches, missing values fail the job.
The fixed alpha signing key, the signer check, and the APK upload are limited to `dev` pushes and
`dev` manual dispatches; pull requests and other refs build with the debug key and upload nothing.
When present, the Gradle gate checks formats, sender/app ID consistency, the Alpha project name,
and separation from any supplied production project ID.

## v1 API direct FCM HTTP v1 credentials

The API requires all three values together:

- `FIREBASE_PROJECT_ID`
- `FIREBASE_CLIENT_EMAIL`
- `FIREBASE_PRIVATE_KEY`

Store the private key as one line with literal `\n` separators. The API converts those separators back to newlines in memory. If all three values are absent, only FCM is disabled. Partial credentials or an invalid `V1_PUSH_ENVIRONMENT` fail startup.

The API does not use `firebase-admin`. It signs a service-account JWT, exchanges it for a short-lived OAuth access token with the `firebase.messaging` scope, caches that token with an early refresh margin, and calls the FCM HTTP v1 `messages:send` endpoint directly. The Teameet API remains the source of notification content, routing, environment isolation, device selection, retries, and delivery-state updates; FCM is only the final Android transport.

When the Alpha host loads `deploy/.env` with `source`, wrap the one-line private-key value in single
quotes. An unquoted PEM assignment contains spaces in `BEGIN PRIVATE KEY` and makes the shell interpret
the remainder as a command even when its line breaks are correctly encoded as literal `\n` sequences.
Validate the file by sourcing it in a subshell without printing any of the three values, and keep the
file mode at `600`.

Production uses the GitHub `production` environment secrets with the names above; `deploy.yml` transfers them through the existing SSM SecureString runtime-env path. Alpha currently keeps the same names in the operator-managed Alpha `deploy/.env`. Do not pass secret values through SSM Run Command arguments or commit an env file.

## CI artifact

The Android Alpha workflow runs Java 17, Gradle 9.1.0, Android API 36, Alpha and production flavor
unit tests, and an Alpha debug APK build. With all Alpha Firebase variables configured, download
the `teameet-alpha-<sha>` artifact from the workflow run. This APK is for controlled device
testing; Play signing/AAB release is a later release gate.

## Delivery diagnostics

`V1PushDevice` keeps delivery metadata without exposing the registration token: `lastSuccessAt`,
`failureCount`, `lastFailureAt`, and `revokedAt`. A successful FCM response updates
`lastSuccessAt`. `UNREGISTERED` and `SENDER_ID_MISMATCH` tokens are revoked; transient failures are
counted and later requests continue. FCM HTTP v1 sends one message per token, capped at 50 concurrent
requests so a large device set cannot create an unbounded burst.

When investigating delivery, select only the metadata above plus environment/platform/user and
installation IDs. Never print or export the `token` column. Confirm in this order:

1. API and worker use the expected `V1_PUSH_ENVIRONMENT` and Firebase project.
2. The device is active (`revokedAt IS NULL`) and has a recent `lastSuccessAt` or traceable failure.
3. The notification row has the expected canonical root-relative `deepLink`.
4. Browser Web Push still succeeds independently if FCM is degraded.

Native FCM auto-init stays disabled until the user has both OS permission and explicit in-app opt-in.
Permission denial or explicit opt-out revokes the server installation and deletes the local FCM token;
token refresh callbacks are ignored without active consent. Logout revokes only the signed-in user's
server registration while retaining local opt-in and the transport token. After the next login, the app
re-registers that installation for the new authenticated user. This prevents cross-account delivery
without forcing the user to repeat consent or wait for a newly issued token.

## Store release gates

The fail-closed signing, versioning, checksum, AAB, rollback, and Play preparation procedure is in
[`android-release.md`](./android-release.md). Alpha intentionally disables App Link
auto-verification because CI debug signing is not a stable trust root. The shell accepts authenticated
downloads only from its exact environment origin and never forwards the session cookie to an external
host; successful file opening still needs a device verdict before full route parity is claimed.

## Required real-device matrix

### Alpha WebView font and network inspection

The Alpha flavor enables WebView remote debugging; the production flavor always disables it, even for
a production debug build. On the USB-connected QA workstation:

1. Enable developer options and USB debugging on the device, then launch the installed Teameet Alpha app.
2. Open `chrome://inspect/#devices` in desktop Chrome and select the Teameet WebView's `inspect` link.
3. In Network, reload the page and verify the `/fonts/pretendard-1.3.9/PretendardVariable.subset.*.woff2` requests
   (for example `subset.91`, which holds basic Latin and common Hangul) return `200` with a font
   response rather than a CSP, MIME, or cache error.
4. In Console, run `document.fonts.check('16px "Pretendard Variable"')` and require `true`.
5. In Elements > Computed, confirm representative Korean text resolves to `Pretendard Variable`.

Record the commit SHA, APK SHA-256, device model, Android version, Android System WebView version, font
request result, and console verdict. Remote inspection availability is diagnostic evidence only; it does
not replace the visual and notification delivery matrix below.

Alpha builds also expose privacy-bounded FCM lifecycle events under the `TeameetFCM` log tag. Tokens,
notification content, routes, and user identifiers are intentionally omitted. Clear stale logs, start
the filtered stream, and then trigger exactly one notification:

```bash
adb logcat -c
adb logcat -v time -s TeameetFCM:I FirebaseMessaging:I '*:S'
```

`message_received` proves delivery reached the app service, `message_suppressed` identifies a local
permission/opt-in gate, and `notification_posted` proves the app handed a notification to Android. A
missing `message_received` after a server-side send requires server fan-out/token investigation. The
production flavor hard-disables these lifecycle logs.

- Fresh install: allow and deny Android notification permission.
- Logged-in registration and logout revoke.
- Foreground, background, and terminated notification receipt.
- Notification tap to the exact root-relative deep link.
- Token refresh and two-device fan-out.
- Negative control: an Alpha token is never selected by a production sender.
