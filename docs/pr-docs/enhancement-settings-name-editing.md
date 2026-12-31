# Settings name editing and desktop welcome: commit and pull request notes

## Suggested commit message

```text
Allow users to update their name in Settings

Display the current name and add a view/edit workflow for updating it.
Allow email and name edits to share a password and save action, while
continuing to support either change independently.

Add a time-based desktop greeting, refresh account details after saves,
and test the account routes and Settings interactions.

Related to issue #3
```

## Suggested pull request title

Allow users to edit their name and add a desktop welcome

## Related issue

- Related to [#3](https://github.com/crdotson/cardiac-crusade-volunteer/issues/3): allow users to view and update their full name and welcome them.

The name-editing feature and desktop greeting are implemented. The greeting is **not displayed on mobile**; a decision on a mobile welcome is deferred. The suggested issue reference is non-closing so the lead can decide whether the partial welcome implementation satisfies the issue or needs follow-up.

## Problem

Volunteers could not change their own names and had to ask a lead or administrator. The Settings page already used view and edit modes for email and password changes, but did not display or edit the current name. A welcome message could add a personal touch on larger screens, while taking up valuable navigation space on mobile.

## Resolution

### Settings view and edit workflow

- Display **Current Name** below **Current Email** in the Security card. Accounts with no name show **Not set**.
- Place **Edit Email** and **Edit Name** together. Either action opens its own input; users may enable both in either order. The name input is prefilled with the current name so a user can correct part of it.
- When one or both inputs are open, use one shared form, one current-password field, one save action, and one cancel action. Passwordless accounts follow the existing email-change behavior and do not see a current-password field.
- Save only changed fields. A blank active field or a save with no changes is rejected. Cancel discards both open drafts and clears the shared password; a failed save keeps the drafts available for correction.
- Refresh the authenticated user after a successful save so Settings and the navbar reflect the change. If the save succeeds but the session cannot be refreshed, report that explicitly.
- Password changes and passkey management remain separate from this form.

### Backend and validation

- Add authenticated `POST /api/settings/change-name` for a name-only change and `POST /api/settings/change-profile` for changes to both name and email. Email-only changes continue to use `POST /api/settings/change-email`.
- The server trims names and rejects missing, non-string, whitespace-only, or unchanged names. Names are stored using parameterized SQL, including names containing apostrophes or SQL-like text. The existing `users.name` column is reused; no schema migration is required.
- For accounts with a password, validate the current password using bcrypt. Accounts without a password follow the existing email-update policy, which allows the authenticated session to make the change without a current password.
- A combined change uses one database transaction: the existing email update, including old OTP cleanup, and the name update commit together or roll back together. The email change refreshes the session cookie with the new email.
- Include the name in password-login and `/api/me` user responses so it is available to the client after sign-in and refresh.

### Desktop welcome and deferred mobile decision

- On desktop, show a right-aligned greeting before the navbar action area, including the volunteer's first space-delimited name component. If no name is set, use the email prefix.
- Use the browser's local hour: **Good Morning** before noon, **Good Afternoon** from noon until 6 p.m., and **Good Evening** thereafter.
- The greeting is recalculated when the navbar renders, including when navigating between app tabs and on a full reload. It does not update on a timer while the page remains unchanged.
- Hide the greeting at the existing mobile navbar breakpoint of **768px and below** to conserve space. Whether and how to welcome users on mobile is intentionally deferred pending experience with the desktop version.

## Implementation files

| File | Purpose |
| --- | --- |
| [`client/src/pages/Settings.tsx`](../../client/src/pages/Settings.tsx) | Current name, shared email/name edit form, save, cancel, validation, and session refresh. |
| [`client/src/context/AuthContext.tsx`](../../client/src/context/AuthContext.tsx) | Optional nullable name on the authenticated user. |
| [`client/src/components/Navbar.tsx`](../../client/src/components/Navbar.tsx) and [`client/src/index.css`](../../client/src/index.css) | Time-based desktop greeting and mobile hiding rule. |
| [`server/account-helpers.js`](../../server/account-helpers.js) and [`server/account-routes.js`](../../server/account-routes.js) | Name validation and updates, authenticated routes, combined transaction, and session refresh for email changes. |
| [`server/index.js`](../../server/index.js) | Name in login and current-user responses. |
| [`client/src/pages/Settings.test.jsx`](../../client/src/pages/Settings.test.jsx) | Settings and greeting interaction tests with mocked authentication and API. |
| [`server/test/account-routes.test.js`](../../server/test/account-routes.test.js) | Account endpoint tests using a mocked database. |
| [`README.md`](../../README.md) | Updated Settings workflow description. |

## Testing performed

From the repository root with dependencies installed:

```sh
npm run test:settings --prefix client
node --test server/test/account-routes.test.js
npm run build --prefix client
```

- **Settings and greeting:** 15 tests passed, including a prefilled name, shared password and combined save, failure retaining drafts, cancel, email-only behavior, passkey-only name editing, and greeting changes on tab navigation.
- **Account routes:** 19 tests passed, including name validation and password checks, passwordless name changes, combined-update rollback, duplicate email and incorrect password rejection, parameterized SQL-like name input, and refreshed email session cookie.
- **Production client build:** passed TypeScript and Vite compilation; Vite reported its existing large-bundle warning.
- The user manually tested the edits and reported that the features, edit/cancel behavior, and state updates on edit/save looked correct.

The automated Settings tests mock API and authentication, and the account-route tests mock database queries and transactions. They do not establish end-to-end behavior against a real PostgreSQL server or real passkey hardware.

## Suggested additional verification

1. As a volunteer, change only the name, then only the email; verify the saved value after a reload and sign-in.
2. Enable both edit actions in either order, change both fields, and verify one password and save update both. Cancel a new draft and verify neither field changes.
3. Check incorrect passwords, blank names, duplicate emails, an account with no name, and a passkey-only account. Verify a failed combined change leaves both saved values unchanged.
4. On desktop, check the greeting and updated name across navigation and reload. On a phone or narrow viewport, confirm the greeting is hidden and the Settings controls remain usable.
5. Confirm the lead's preferred disposition for #3 and whether a separate mobile-welcome follow-up is needed.
