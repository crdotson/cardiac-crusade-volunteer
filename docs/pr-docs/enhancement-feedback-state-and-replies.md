# Feedback states and replies: commit and pull request notes

## Suggested commit message

```text
Add feedback states, replies, and admin unread tracking

Introduce submitted, withdrawn, approved, and rejected states with
explicit reopening, optional decision messages, and threaded replies.
Retain withdrawn entries for administrators and limit reply frequency.

Add admin unread indicators, state views, contextual help, and privacy
protections. Reuse a view/edit user dialog on Feedback without leaving
the current thread.

Add feedback, navigation, and user dialog regression tests.

Related to issue #7
```

## Suggested pull request title

Enhance feedback with states, replies, and admin workflow

## Related issue

- Related to [#7: Introduce Feedback System](https://github.com/crdotson/cardiac-crusade-volunteer/issues/7), specifically the enhancement for feedback states, conversation, moderation, spam mitigation, and privacy. The reference is non-closing so the lead can decide the issue's disposition.

## Problem

The existing feedback log recorded submissions and email delivery but did not provide a conversation or a clear decision workflow. Users could not withdraw feedback while retaining an administrator-visible record, and administrators had no shared unread queue to identify new submissions or replies. Looking up a submitter also needed to avoid exposing contact details in the log or interrupting the feedback workflow.

## Resolution

### States and decisions

| State | Behavior |
| --- | --- |
| **User Submitted** | New and reopened feedback; an administrator can approve or reject it. |
| **Admin Approved** | An administrator has approved the feedback. Reopen it before making a different decision. |
| **Admin Rejected** | An administrator has rejected the feedback. Reopen it before making a different decision. |
| **User Withdrawn** | The submitter has withdrawn the feedback. It is hidden from the submitter but retained, including any replies, for administrators as a read-only record. |

- Only the submitter can withdraw an entry, and the UI asks for confirmation. Withdrawal is a status change, not deletion; administrators can inspect **all** withdrawn entries, including those without replies.
- Administrators can approve or reject submitted feedback. For approved or rejected feedback, **Reopen** returns it to **User Submitted** before another decision. Approve, reject, and reopen may include an optional message in the thread.
- The server enforces the allowed transitions and refuses changes or replies to withdrawn feedback. Status changes and any accompanying reply are processed in one transaction.

### Replies, access, and privacy

- Users can reply to their own feedback; administrators can read and reply to any entry. The thread twisty shows the reply count and expands or collapses the conversation without implying a state change.
- Feedback and reply text is trimmed, required when sent, and limited to 10,000 characters. Replies are limited to **20 per user across threads in a rolling 10 minutes**; a decision message counts as a reply. Author locking serializes rate-limit checks so concurrent requests cannot bypass that check. The limit applies to replies, not new feedback submissions.
- Thread and list endpoints enforce ownership for non-admin users. Admin-authored entries and replies are displayed as **Cardiac Crusade Admin** rather than exposing the administrator's name or contact details. Other submitters are identified by name in the log; administrators can look up the specific account by ID when needed.
- New submissions retain the existing email notification behavior. Replies and decisions appear in the application and do **not** send email notifications. SMTP delivery failure is recorded without discarding the submission.

### Administrator attention queue

- Unread is a **shared administrator flag per feedback entry**, not a separate read state for each administrator. New submissions, user replies, and withdrawals are unread. Expanding a thread marks it read; administrators can also explicitly mark it read or unread.
- Unread entries are highlighted. The Feedback navigation icon shows an admin-only unread count, including withdrawn feedback; an unavailable indicator is shown if the count cannot be fetched. Local feedback activity triggers a refresh, and the count and log refresh every 30 seconds while visible and when the page becomes visible again.
- The default view is **Open + Any Unread**, with **Show unread only** enabled: it shows unread feedback in every state. Turning that toggle off shows all open feedback plus unread items in other states.
- **Open**, **Approved**, **Rejected**, and **Withdrawn** are state-specific views and share the same unread toggle. An expanded thread that becomes read remains visible in its current view until closed. Reopening from a state-specific view switches to **Open**.
- A contextual help icon beside the view controls explains the current filter and relevant expanded-thread behavior. It works on hover and by click.

### Shared user view/edit dialog

- Extract the user dialog into a reusable component, with view and edit modes consistent with the Settings UI. **Edit** enables the fields, **Cancel** restores the saved values, and **Save Changes** refreshes the saved user and returns to view mode. Save and refresh failures are reported.
- On Feedback, **View user details** loads the submitter by user ID and opens the dialog in view mode over the current page. Duplicate names do not affect selection. Closing it returns focus to the action and preserves the selected view, unread toggle, open thread, and reply draft.
- On Users, the existing table **Edit** action still opens directly in edit mode. The administrator's `/users?userId=...` deep link opens the specified user in view mode. Existing role and supervisor choices and account refresh when editing oneself remain in place.

### Database and API

- Startup initialization adds `admin_unread` and `user_is_admin` to `feedback`, creates `feedback_replies` and its author/time and thread indexes, and sets the default feedback state to `User Submitted`.
- Existing `Reviewed` entries are marked read; existing `New` and `Reviewed` entries become `User Submitted`, since the previous review status did not imply approval. When adding `user_is_admin` to an existing database, historical entries are classified using the submitter's current role.
- The feedback router provides the list and submission endpoints, `GET /api/feedback/unread-count`, thread retrieval and replies, withdrawal, read/unread updates, and administrator state updates. Entry access and state transitions are checked server-side.

## Implementation files

| File | Purpose |
| --- | --- |
| [`server/index.js`](../../server/index.js) | Feedback schema initialization, migration, and reply indexes. |
| [`server/feedback-routes.js`](../../server/feedback-routes.js) and [`server/feedback-helpers.js`](../../server/feedback-helpers.js) | Feedback access, replies, state transitions, unread tracking, rate limit, validation, and existing email notification. |
| [`client/src/pages/Feedback.tsx`](../../client/src/pages/Feedback.tsx) | Feedback threads, decisions, withdrawal, administrator views, contextual help, and user dialog integration. |
| [`client/src/components/Navbar.tsx`](../../client/src/components/Navbar.tsx) and [`client/src/utils/feedback-events.ts`](../../client/src/utils/feedback-events.ts) | Administrator unread badge and activity-triggered refresh. |
| [`client/src/components/UserDetailsDialog.tsx`](../../client/src/components/UserDetailsDialog.tsx) and [`client/src/pages/Users.tsx`](../../client/src/pages/Users.tsx) | Shared view/edit dialog and Users page integration. |
| [`client/src/index.css`](../../client/src/index.css) | Feedback, badge, filter, and dialog-related styling. |
| [`server/test/feedback-routes.test.js`](../../server/test/feedback-routes.test.js), [`client/src/pages/Feedback.test.jsx`](../../client/src/pages/Feedback.test.jsx), [`client/src/pages/Users.test.jsx`](../../client/src/pages/Users.test.jsx), and [`client/src/components/Navbar.test.jsx`](../../client/src/components/Navbar.test.jsx) | Backend and frontend regression coverage. |
| [`README.md`](../../README.md) | Feedback behavior and administrator workflow. |
| [These notes](./enhancement-feedback-state-and-replies.md) | Commit, PR, implementation, and testing reference. |

The new dialog, feedback event helper, and frontend test files must be included with the modified files when staging.

## Testing performed

With dependencies installed, from the repository root:

```sh
node --test server/test/feedback-routes.test.js
cd client && npm exec -- vitest run src/pages/Feedback.test.jsx src/pages/Users.test.jsx src/components/Navbar.test.jsx
```

Run the build and diff check from the repository root:

```sh
npm run build --prefix client
git diff --check
```

- **Backend:** 15 tests passed, covering submission and SMTP success/failure, role-scoped access, privacy, reply and decision workflows, reopening, withdrawal, unread counts, and the reply limit.
- **Frontend:** 32 tests passed, covering filters and contextual help, thread/read behavior, decisions and reopening, unread badge behavior, and user view/edit/cancel/save including duplicate names, missing users, errors, and preservation of the feedback draft and view.
- **Build:** TypeScript and the Vite production build passed. Vite reported its large-bundle warning.
- The user reported the feedback changes and both the Feedback user popup and existing Users view/edit workflow working well during manual testing. A mobile-width help control was also checked in an isolated mock preview.

The backend tests use a fake database and mail transport; frontend tests mock the API and authentication. They do not prove PostgreSQL migrations, real concurrent locking, live SMTP delivery, or end-to-end behavior in a deployed environment.

## Suggested additional verification

Use an isolated test deployment and disposable accounts. These checks create feedback and change user records; withdrawn feedback is retained.

1. As a user, submit feedback, add a reply, then withdraw it. Verify the confirmation, removal from the user's list, and administrator visibility and read-only thread, with and without replies.
2. As an administrator, approve and reject separate submissions with optional messages. Reopen each and verify another decision requires the reopened state. Verify decision messages appear in the thread.
3. Check unread highlighting, icon count, mark read/unread, all state views, and both settings of **Show unread only**. Expand an unread thread and verify it remains visible until closed, then check periodic and activity-driven refresh.
4. With two users sharing a name, open the correct user's details from Feedback. Edit and cancel, then save an intended change; close the dialog and verify the filter, open thread, and unsent reply are intact. Check the existing Users table edit and ID-based deep link.
5. Verify non-admin access is limited to the user's own non-withdrawn entries and that administrator identity is shown as **Cardiac Crusade Admin**. Exercise the reply limit with disposable accounts and confirm a rate-limited optional decision message does not change the state.
6. On a database containing legacy `New` and `Reviewed` feedback, check the startup migration and resulting states and unread flags. Verify SMTP success and failure handling separately without relying on reply email notifications.
