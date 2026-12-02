# Cardiac Crusade Volunteer App

A comprehensive web application for coordinating volunteers to map Automated External Defibrillators (AEDs) and save lives during cardiac emergencies. 

## Key Features

### Map Screen & Discovery
- **Import by Category**: Discover businesses via Google Places based on specific categories (e.g., Gyms, Restaurants, Schools).
- **Import by Area**: Draw a circular area on the map to search for all businesses within a specific radius.
- **Manual Addition**: Manually add locations with Google Places Address Autocomplete support.
- **Geolocation Support**: Use the "📍 Use My Location" feature to instantly capture coordinates and address.
- **Excel-like Filtering**: Powerful real-time filtering for search results (by name, address, or category) before confirming imports.
- **Geographical Assignment**: Assign volunteers to specific areas by drawing rectangles on the map.

### Management & Reporting
- **User Hierarchy**: Supports Admins, City Coordinators, CHAARG Leaders, and Volunteers with cascading reporting.
- **Audit Logs**: Full history of status changes for every location.
- **Location Details**: Deep links to `aed.new` for official mapping and confetti-celebration for completed tasks.
- **Mobile-First Design**: Optimized for field use with touch-friendly map controls.
- **Feedback**: Users can submit feedback, exchange replies with administrators, and withdraw their own entries. Administrators can approve or reject feedback, track unread activity, and inspect withdrawn submissions. Replies are limited to 20 per user per 10 minutes.

### Security
- **Multi-Method Auth**: Supports Passkeys (FIDO2/WebAuthn), Social Login (Google/Facebook), and OTP-secured Email/Password.
- **Volunteer Signup**: Accounts are created only after a password or verified passkey is provided. If passkey-only setup fails, return to signup to choose a password; a passkey can be added later in Settings.
- **Account Recovery**: The login page can send a short-lived recovery code to the account email using the configured SMTP server. After entering it, the user may set a password or add a passkey. Existing passkeys remain registered. Email ownership is not verified at signup; requiring verification remains a future improvement.
- **Passkey sign-in**: Leave the email field blank to use a discoverable passkey, or enter the account email to use an existing non-discoverable passkey.
- **Future security improvements**: Require fresh authentication before adding sign-in methods, and consider email ownership verification. Recovery request IP throttling is per application process; the per-code attempt limit is stored in PostgreSQL.
- **Signup testing**: See the [signup defect notes](docs/pr-docs/defect-signup-passkey-skip-pr.md) for the flow, automated tests, and manual retesting steps.
- **Admin Controls**: Manage Google API keys and project settings directly from the UI.

### Feedback
- Users can submit feedback, exchange replies with administrators, and withdraw their own entries
  - Feedback withdrawals are retained for administrators and become read-only. 
- New submissions send an email when SMTP is available; replies and decisions are visible in the feedback page but do not send email notifications.
- Administrator replies are shown as “Cardiac Crusade Admin,” and administrators can open a submitter's user record from the log. 
- Existing `Reviewed` entries migrate as read, while `New` entries migrate as unread; both become `User Submitted` because review did not imply approval.
- Administrators can approve or reject submitted feedback. 
  - To reconsider a decision, reopen it to return it to `User Submitted` before making a new decision; each action can include an optional thread message.
  - Reopening a decision in a state-specific view switches the view to **Open** (see below)
- Expanding the replies marks feedback read for administrators; they can also mark it read or unread using the status controls, and a user reply or withdrawal marks it unread. 
- User details open in a dialog on the feedback page in view mode, with an explicit Edit action, leaving the thread and draft in place. 
- Feeback Views and Options
  - **Show unread only** is enabled by default (Limits records to unread only)
    - Expanded threads remain visible until closed if opening them marks them read;
  - **Open + Any Unread** special view that shows unread feedback in every state, including withdrawn feedback.
    - Admin's default view when opening feedback page to show new and notable updates.
    - Turning off unread only, shows all open feedback plus unread feedback in other states. 
  - Status Views
    - **Open** - shows only Open records
    - **Approved** - shows only Admin approved records
    - **Rejected** - shows only Admin rejected records
    - **Withdrawn** - shows only user withdrawn (deleted) records
    - NOTE: Use the help icon next to the view controls for an explanation of the current selection.
- Administrators see highlighted unread entries and a count on the feedback icon. 
  - The count and admin log refresh every 30 seconds while the page is visible and when it becomes visible again.

## Local Deployment (Testing)

The recommended way to deploy the application locally for testing after making changes is using **Docker Compose**.

### Prerequisites
- [Docker](https://docs.docker.com/get-docker/)
- [Docker Compose](https://docs.docker.com/compose/install/)

### Quick Start
1.  **Clone the repository**:
    ```bash
    git clone https://github.com/dotson97/cardiac-crusade.git
    cd cardiac-crusade
    ```
2.  **Configure Environment**:
    Copy the example environment file and adjust values if needed. 
    You can specify a custom `BASE_PATH` here to change the URL path the app is deployed under without requiring a rebuild:
    ```bash
    cp .env.example .env
    ```
3.  **Build and Run**:
    Use Docker Compose to build the images and start the services:
    ```bash
    docker compose up --build -d
    ```
4.  **Access the App**:
    Open your browser and navigate to:
    `http://localhost:1443`

### Administrative Configuration
After logging in for the first time:
1. Navigate to the **Settings** page.
2. Select **Edit Admin Settings**, provide your **Google Places API Key**, and set the **Default Map Center** as latitude and longitude (e.g., `38.0406, -84.5037`).
3. Select **Save Admin Settings**, or **Cancel** to discard changes. Login screen content is edited and saved separately in its own section. 
4. Select **Login Screen Rich Content & Pictures**, or **Cancel Login Content** restores the last saved content; uploaded images remain stored even if they are removed from the draft.

**NOTE:** On narrower screens, Admin Controls appear below Security.

## Settings (Cog-Icon)
### Security (All Users)
* Edit Email and/or Name (requires current-password if your account has a password)
* Add or change a password; removing it requires verifying a registered passkey.
* Register or delete passkeys. The last passkey cannot be removed unless the account has a password.
### Admin Controls (Admin Only)
* System / Server configuration, see quick-start
### Login Screen Rich Content & Pictures (Admin Only)
* Rich Editor for Login / Welcome screen

## Testing
### Setings Page
To run the settings interaction tests, use `npm run test:settings --prefix client`.

## Troubleshooting
- **Logs**: View application logs using `docker compose logs -f`.
- **Database**: The PostgreSQL database is persistent and stored in the `pgdata` volume.
- **Reset**: To completely reset the environment, run `docker compose down -v`.

---
© 2026 [Cardiac Crusade](https://cardiaccrusade.org/)
