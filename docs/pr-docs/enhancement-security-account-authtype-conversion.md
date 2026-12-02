# Security account authentication conversions: commit and pull request notes

## Suggested commit message

```text
Secure passkey management and add account recovery

Require an authenticated account for existing-user passkey registration
and prevent removal of the last available password or passkey. Support
adding passwords and verifying a passkey before password removal.

Replace the placeholder OTP flow with SMTP-backed, single-use account
recovery that can set a password or register a passkey. Preserve open
volunteer signup and support both discoverable and email-directed
passkey login.

Send account change notifications for name and email updates made by
password users, matching the existing passkey-only behavior.

Add authentication, recovery, UI, and PostgreSQL concurrency tests.

Related to issue #9

Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>
```

## Suggested pull request title

Secure account authentication conversions and add email recovery

## Related issue

- Related to [#9: Security Settings - Password, Password + Passkey, and Passkey Only conversions and maintenance](https://github.com/crdotson/cardiac-crusade-volunteer/issues/9).
- This reference is non-closing so the issue can remain open until the external SMTP, recovery, and real-device passkey tests are complete.

## Problem

Settings did not provide a complete way to add or remove a password for passkey-only or combined accounts. A passkey-only user could delete their last registered passkey, leaving no password or passkey for a later sign-in. A registered passkey also does not necessarily mean that the user can still access that authenticator.

During the request assessment, the existing-account passkey registration endpoints were found to be publicly accessible and selected the account using a supplied email address. An unauthenticated requester could therefore attempt to register a passkey on an existing account. Open volunteer signup is a separate flow and must continue to work without administrator approval.

The existing forgot-password flow generated a code and logged it, but did not send email. It also offered only a password reset, not a way for a passkey-only user to regain access with a new passkey.

## Resolution and user flows

| Starting account | Action | Result |
| --- | --- | --- |
| Password only | Register a new passkey in Settings | Password and passkey |
| Password and passkey | Delete a passkey in Settings | Password remains; deleting the last passkey produces a password-only account |
| Password and passkey | Remove Password, then verify a registered passkey | Passkey only |
| Passkey only | Add Password with a new password and confirmation | Password and passkey |
| Passkey only | Delete a passkey | Allowed only if another registered passkey remains; otherwise add a password or another passkey first |

- Settings displays **Add Password** for a passkey-only account and **Change Password** for an account with a password. Adding a password does not ask for a nonexistent current password. Changing an existing password requires the current one.
- **Remove Password** is offered when the account has both a password and a registered passkey. The user must confirm the action and successfully authenticate with a registered passkey before the password is removed. Cancelling or failing verification leaves the password unchanged.
- The server enforces the last-method rule independently of the UI. Password removal and passkey deletion use conditional database updates so concurrent requests cannot remove both methods.
- The guard checks registered credentials, not whether every remaining passkey is still accessible. Email recovery provides a way to add a new password or passkey if registered devices are unavailable, subject to access to the account email and working SMTP delivery.
- Passkey sign-in can use a discoverable passkey with the email field blank. Entering the account email instead allows use of an existing non-discoverable passkey. New existing-account registrations request a discoverable credential.

## Security and backend implementation

### Existing-account passkey registration

- `POST /api/auth/fido2/register-options` and `POST /api/auth/fido2/register-verify` now require an authenticated session. Both use the session's user ID rather than a client-supplied email to identify the account.
- Registration challenges are account-bound, expire after five minutes, and are consumed on verification. Duplicate credential IDs are rejected for that account.
- Existing-account registration still relies on the signed-in session; it does not require the user to re-enter a password or verify another passkey. Fresh authentication for adding a sign-in method remains a future security improvement.
- Public signup remains separate: `/api/signup/passkey-options` and `/api/signup` continue to create new volunteer accounts with a password, a verified passkey, or both. Existing signup tests were rerun.

### Authentication-method changes

- The security router handles existing-account passkey registration and deletion, password addition/change, and the passkey challenge and verification required to remove a password.
- Passwords are checked on the server for a minimum of eight characters. Changing an existing password verifies the current password; an update also checks that the stored password did not change during the request.
- Passkey removal is rejected if the requested credential is absent or its removal would leave neither a password nor another registered passkey. Password removal checks that the verified passkey is still registered when the database update occurs.
- Passkey counter updates during login and account settings verification update the matching credential in the database rather than replacing a previously read credential list. This avoids restoring a passkey that was concurrently removed.
- Password login now uses the same invalid-credentials message for a passkey-only account as for other invalid password logins. This reduces an explicit account-type disclosure; generic recovery wording alone does not guarantee that all endpoints are immune to account enumeration.

### Email recovery

- The login page links to **Forgot Password or Passkey?**. The public request response says that a recovery code will be sent *if* an account exists, rather than confirming whether the address is registered.
- Recovery uses the configured SMTP settings, including the database-configured sender. It sends a six-digit code to the account email, generates the code using a cryptographically secure random number, and stores its hash rather than logging the code.
- Codes expire after **10 minutes**. Three incorrect attempts block further code attempts for **five minutes**. A new code request is limited to once per email per minute, subject to the block. Recovery endpoints also apply an IP limit of **30 requests per 15 minutes per application process**.
- A valid code is consumed and exchanged for a restricted, randomly generated recovery token. Only a hash of the token is stored; it expires after **15 minutes** and is consumed when a password is set or a passkey is added. Recovery checks that the account still has the same email address.
- After code verification, the user chooses **Set a Password** or **Add a Passkey**. Adding a passkey does not require creating a password and does not remove existing passkeys. The user then returns to sign in.
- SMTP failures are logged on the server; the public response remains generic rather than revealing whether an account exists or delivery succeeded. The local development environment cannot verify live SMTP delivery.
- Startup adds recovery-related columns to `otp_storage` and invalidates legacy OTP hashes that lack the new issuance timestamp. Previously issued codes and old reset tokens should not be relied on across deployment.

### Account change notifications (minor related fix)

Live email testing of profile changes on a local environment found that name and email changes made by users with a password sent no notification. Only the passkey-only `verify-and-change` route called `sendAccountChangeNotification`, although the README says users are notified of email and name updates. This was pre-existing behavior (no commit removed it), not a regression from this work.

- `POST /api/settings/change-name`, `change-email`, and `change-profile` in `server/account-routes.js` now send the same notifications as `verify-and-change`: a name change notifies the previous account email; an email change notifies both the old and new addresses.
- The previous email comes from the authenticated session. Sending is asynchronous and failures are only logged, so SMTP problems never block or fail the account update.
- No new automated test covers these calls; the router does not currently allow a mail transport to be injected. Existing account tests still pass. Verify manually (see checklist item 11).

## Known limitations and follow-up

- Signup does **not** require email ownership verification or administrator approval. Successful recovery demonstrates access to the current mailbox, but does not prove that the mailbox owner originally created the account. A future email-verification feature should clear any verification state when an account email changes.
- A signed-in session can add a password or passkey without a fresh challenge of an existing authentication method. Reauthentication for these sensitive changes remains a future improvement.
- Passkey registration and password-removal challenges are stored in application-process memory. Recovery IP throttling is also per process; the OTP attempt limit is stored in PostgreSQL. Multi-replica deployments would need appropriate routing or shared coordination for these process-local controls.
- Recovery depends on access to the account email and a working SMTP configuration. No recovery-link flow was added; recovery currently uses a code.
- These changes do not prove that a remaining registered passkey is accessible on a particular device. The removal guard protects the number of registered methods, while recovery addresses unavailable devices.

## Implementation files

| File | Purpose |
| --- | --- |
| [`server/security-routes.js`](../../server/security-routes.js) | Authenticated passkey registration, deletion, password addition/change, and verified password removal. |
| [`server/recovery-routes.js`](../../server/recovery-routes.js) | SMTP code delivery, recovery verification, password reset, and recovery passkey registration. |
| [`server/index.js`](../../server/index.js) | Mounts the new routers, migrates recovery storage, updates passkey login counters, and makes password login errors generic. |
| [`server/account-routes.js`](../../server/account-routes.js) | Updates the verified passkey counter without replacing the full credential list, and sends change notifications for password-user name/email updates. |
| [`client/src/pages/Settings.tsx`](../../client/src/pages/Settings.tsx) and [`client/src/utils/password-validation.ts`](../../client/src/utils/password-validation.ts) | Add/change/remove password actions and validation. |
| [`client/src/pages/Login.tsx`](../../client/src/pages/Login.tsx) and [`client/src/pages/ForgotPassword.tsx`](../../client/src/pages/ForgotPassword.tsx) | Optional email-directed passkey login and the code-based recovery UI. |
| [`server/test/security-routes.test.js`](../../server/test/security-routes.test.js), [`server/test/recovery-routes.test.js`](../../server/test/recovery-routes.test.js), and [`server/test/security-integration.test.js`](../../server/test/security-integration.test.js) | Endpoint and PostgreSQL integration coverage. |
| [`client/src/pages/Settings.test.jsx`](../../client/src/pages/Settings.test.jsx), [`client/src/pages/ForgotPassword.test.jsx`](../../client/src/pages/ForgotPassword.test.jsx), and [`client/src/pages/Login.test.jsx`](../../client/src/pages/Login.test.jsx) | Settings, recovery, and passkey-login UI tests. |
| [`README.md`](../../README.md) | User-facing authentication, recovery, and limitations summary. |
| [These notes](./enhancement-security-account-authtype-conversion.md) | Commit, PR, implementation, and test reference. |

Both new server router files are required at runtime and must be included with the other changes when committing. The new tests and these notes should also be included.

## Testing performed

With dependencies installed and Node.js 24 or newer, from the repository root:

```sh
node --test server/test/security-routes.test.js server/test/recovery-routes.test.js server/test/signup-routes.test.js server/test/account-routes.test.js client/src/utils/password-validation.test.js
```

**34 tests passed**, covering authenticated and account-bound registration, challenge reuse rejection, last-passkey protection, password addition and verified removal, recovery email construction, code and token use, signup, existing account updates, and password validation. The new endpoint tests use fake database and WebAuthn implementations and a fake mail transport.

```sh
cd client
npm exec -- vitest run src/pages/Settings.test.jsx src/pages/ForgotPassword.test.jsx src/pages/Login.test.jsx
```

**21 UI tests passed**, covering Settings, recovery choices, password confirmation, and discoverable or email-directed passkey login. API and WebAuthn calls are mocked.

From the repository root, run:

```sh
npm run build --prefix client
git diff --check
```

The TypeScript/Vite production build and diff check passed. Vite reported its large-bundle warning.

### PostgreSQL integration

**Seven integration tests passed** against a temporary isolated PostgreSQL 15 container. They exercised real SQL for registration and password changes; concurrent passkey deletions; concurrent password and passkey removal; email recovery and single-use tokens; password and passkey recovery; code blocking and expiration; and invalidation after an email change. The mail transport and WebAuthn verification were stubbed. The temporary container was stopped and removed.

To repeat with an **empty, disposable** PostgreSQL database:

```sh
TEST_POSTGRES_URL='postgresql://USER:PASSWORD@HOST:PORT/DATABASE' \
  node --test server/test/security-integration.test.js
```

The test creates `users`, `settings`, and `otp_storage` tables and test records in that database. Do not point it at a shared or production database.

The automated checks do **not** prove live SMTP delivery, the deployed application's startup migration, real browser/authenticator behavior, or full end-to-end recovery. Those checks remain open below.

## External test deployment: remaining manual verification

Use the external test deployment, disposable accounts, and email inboxes the tester controls. These tests change passwords and passkeys; avoid production accounts. Use a supported browser and authenticator over HTTPS with the deployment's WebAuthn `RP_ID` and `ORIGIN` configured for its domain. Because SMTP is unavailable in local development, live delivery must be checked on the external test system.

1. **Live SMTP and generic response:** Request recovery for a disposable existing account and confirm a message arrives at its configured account address, uses the configured sender, and contains a usable six-digit code. Request recovery for a nonexistent address and confirm the same generic UI response. Check server logs if the expected email does not arrive.
2. **Forgot password:** With a password account, request and enter the emailed code, choose **Set a Password**, and save matching new passwords without entering the old password. Sign out if needed and verify the new password works. Confirm a mismatched confirmation is rejected.
3. **Passkey-only recovery by passkey:** Create or use a passkey-only test account and make the original authenticator unavailable for the recovery test. Request and enter the emailed code, choose **Add a Passkey**, and register a passkey on a new device or authenticator. Sign in with the new passkey; verify the original registered passkey remains available on the original device and no password was forced.
4. **Passkey-only recovery by password:** For another passkey-only test account, recover using the email code and choose **Set a Password**. Sign in with the new password and verify the existing passkey remains registered and usable.
5. **Conversion and lockout guards:** Add a password to a passkey-only account and verify both methods after signing out. Remove the password from a combined account, complete the passkey challenge, and verify passkey sign-in. Cancel or fail the challenge on a separate attempt and confirm the password remains. Attempt to delete the final passkey from a passkey-only account and confirm it is rejected; add a password or another passkey before retrying.
6. **Existing-account registration:** Sign in to a disposable password account, register a passkey, and verify both sign-in methods after logout. Confirm unauthenticated requests to the existing-account registration endpoints are rejected, without affecting the separate public signup flow.
7. **Signup regression:** Test new password-only, passkey-only, and combined volunteer signups. Confirm no administrator approval is required and each account can sign in using its selected method or methods.
8. **Passkey login variants:** On real devices, test a discoverable passkey with the email field blank. Where a suitable existing non-discoverable credential is available, enter the account email and verify email-directed passkey sign-in.
9. **Recovery safeguards:** On disposable accounts, check an incorrect or expired code, the three-attempt block, code reuse, and reuse of a recovery token after completing recovery. Confirm recovery does not continue after the account email changes. Allow for the one-minute resend cooldown and five-minute block when repeating attempts.
10. **Deployment migration:** On an isolated test database containing prior application data, verify startup succeeds, existing users and passkeys remain intact, and new recovery requests work. Old in-flight codes and reset tokens should be treated as invalid after deployment.
11. **Account change notifications:** As a password user, change the name and then the email. Confirm the name notice arrives at the previous address, and the email change notifies both the old and new addresses. Repeat with a passkey-only account and confirm the existing notifications still arrive. Confirm the change still succeeds when SMTP is unavailable.
