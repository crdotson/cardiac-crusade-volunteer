# Settings view and edit modes: commit and pull request notes

## Suggested commit message

```text
Improve settings view and edit workflows

Start security and admin settings in view mode, with separate edit,
save and cancel actions. Add a login content preview and draft cancel
flow, and keep admin and login content saves independent.

Improve responsive settings and navbar layouts, display the user's role
in Settings, add interaction tests, and fix an invalid CSS selector.

Related issues
- Closes Issue #12 - Settings page security controls and responsive layout.
- Closes Issue #13 - Admin controls and login-content editing.
```

## Suggested pull request title

Improve Settings view/edit modes and responsive layout

## Related issues

- Closes #12 - Settings page security controls and responsive layout.
- Closes #13 - Admin controls and login-content editing.

## Problem

Settings previously displayed email, password, and admin inputs as editable forms immediately. The settings grid always reserved two columns, even for users without admin controls, and could compress both cards on smaller screens. Login content opened in edit mode, and its save action could be used without changes.

## Resolution

### Security and role visibility

- Show the current email in view mode, with **Edit Email** opening the change form. The current-password requirement remains conditional on whether the account has a password.
- Show **Change Password** separately. Successful email or password updates return their respective form to view mode; failures leave the form available for correction. Cancel clears the corresponding draft and password visibility state.
- Keep passkey registration, listing, and deletion available as before.
- Display the user's role beneath the Settings heading, including when the mobile navbar hides its role label.
- Dismiss a success message on subsequent settings activity; a late response from an earlier action does not replace newer activity with an outdated success message.

### Responsive layout

- Use a single, maximum 550px security column for non-admin users rather than reserving an empty admin column.
- Show Security and Admin Controls side by side for administrators above 900px; at 900px and below, stack Security above Admin Controls. Login content remains below both and spans the available grid.
- Allow the shared navbar's email to truncate as the header becomes constrained instead of forcing the controls onto another row prematurely.
- Retain the existing **768px mobile-navbar breakpoint** across the application. The compact fonts and controls may therefore activate before the header actually meets the logo; this is an accepted trade-off for consistency with Map, List, Reporting, and other pages.

### Admin settings and login content

- Start Admin Controls in view mode. **Edit Admin Settings** enables the existing inputs; **Save Admin Settings** saves them and returns to view mode. **Cancel** restores the values present when editing began. Database actions remain available independently.
- Start the rich-content editor in **Live Login Preview**. Enable **Save Login Content** only when the content differs from the saved version, comparing browser-normalized HTML. A successful save updates the saved baseline without discarding changes made during an in-flight save.
- **Cancel Login Content** restores the last saved content and returns to preview, including when viewing an unsaved draft in preview mode. Uploaded images are stored immediately and are not deleted by cancelling the draft.
- Disable content save, cancellation, and tab switching as appropriate during an image upload, and report a file-read failure.
- Save admin settings and login content independently so an admin settings save cannot publish an unrelated login-content draft.

### CSS cleanup

Escape the slash in the existing `status-business-closed-/-does-not-exist` selector. This removes the CSS minification warning while retaining the style for later evaluation.

## Implementation files

| File | Purpose |
| --- | --- |
| [`client/src/pages/Settings.tsx`](../../../client/src/pages/Settings.tsx) | View/edit states, cancellation, independent saves, status messages, and role subtitle. |
| [`client/src/components/RichTextEditor.tsx`](../../../client/src/components/RichTextEditor.tsx) | Controlled preview/edit mode and upload-state handling. |
| [`client/src/components/Navbar.tsx`](../../../client/src/components/Navbar.tsx) and [`client/src/index.css`](../../../client/src/index.css) | Responsive navbar and settings grid, disabled-save styling, and selector fix. |
| [`client/src/pages/Settings.test.jsx`](../../../client/src/pages/Settings.test.jsx) | Settings interaction regression tests with mocked API and authentication. |
| [`client/package.json`](../../../client/package.json) and [`client/package-lock.json`](../../../client/package-lock.json) | Test command and test dependencies. |
| [`README.md`](../../../README.md) | Settings instructions and test command. |

No backend API or database schema changes are required.

## Automated and browser checks

From the repository root with dependencies installed:

```sh
npm run test:settings --prefix client
node --test client/src/utils/password-validation.test.js
npm run build --prefix client
```

The 11 Settings tests and 4 password-validation tests passed. They cover security edit/cancel and failure flows, passkey-only email changes, admin save/cancel and failure handling, independent saves, stale success messages, rich-content dirty checking and cancellation, and upload-in-progress controls. The production client build passed; Vite still reports its separate large-bundle warning.

Browser checks used a temporary mock API, not the deployed application. They covered admin and volunteer layouts at widths from 320px to 1440px, the 900px grid transition, header behavior around 768px, admin editing and saving, and rich-content cancellation at mobile width. They do not replace testing against the live backend, real passkeys, image storage, or physical devices.

## Suggested manual verification

1. As a volunteer, verify the role subtitle, email and password view/edit/cancel flows, and existing passkey actions.
2. As an administrator, verify view/edit/save/cancel for multiple admin fields and confirm database actions remain available.
3. Edit login content, switch between edit and preview, cancel, and confirm the last saved content is restored. Save a change and repeat. Check image upload and cancellation, noting that uploaded images remain stored.
4. Verify success messages disappear on subsequent activity and failed saves retain drafts.
5. Test on a phone and a desktop/monitor, including 768px navbar and 900px card transitions, long email addresses, and the shared navigation on Map, List, Reporting, and Users. Evaluate whether Security-first stacking remains the preferred mobile order.
