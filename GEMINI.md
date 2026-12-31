# Cardiac Crusade Volunteer App - Deployment Summary

## Application Overview
- **Type**: Full-stack application.
- **Frontend**: Vite/React (supports path-agnostic builds via `VITE_BASE_PATH`).
- **Backend**: Node.js/Express.
- **Database**: PostgreSQL (requires `PGDATA` to be a subdirectory of the mount point, e.g., `/var/lib/postgresql/data/pgdata`).

## Infrastructure & Deployment
The application is deployed on a k3s cluster (`stormbringer`) using a GitOps workflow.

### CI/CD Workflow
1. **Trigger**: Pushing changes to the source repository (GitHub) triggers a Tekton pipeline.
2. **Tekton Pipeline (`build-pipeline`)**:
   - **`fetch-repository`**: Clones the source code.
   - **`build-image`**: Uses Kaniko to build the container image. It passes `VITE_BASE_PATH` as a build argument to ensure the frontend is correctly configured.
   - **`update-manifest`**: A Python-based Task that:
     - Clones the `stormbringer-k3s-config` repository.
     - Generates/Updates the `deployment.yaml` with the new image tag (from the local registry at `192.168.205.12:30501`).
     - Includes all necessary resources: `PersistentVolumeClaim` (Longhorn), PostgreSQL `Deployment` & `Service`, and the application `Deployment`, `Service`, and Traefik `IngressRoute`.
     - Pushes the updated manifests back to the config repo.
3. **Argo CD**:
   - Watches the `stormbringer-k3s-config` repository (`apps/cardiac-crusade-volunteer` path).
   - Automatically syncs changes to the cluster.

### Key Deployment Details
- **Test URL**: [https://test-cardiaccrusade.dotson97.org](https://test-cardiaccrusade.dotson97.org)
- **Deployment Time**: Changes typically take about **3 minutes** to reflect on the test site after a push.
- **Registry**: Uses a local insecure registry at `192.168.205.12:30501`. All cluster nodes must have this configured in `/etc/rancher/k3s/registries.yaml`.
- **TLS**: Uses the `dotson97-wildcard-tls` secret for HTTPS.

## Operational Notes
- The application is now **path-agnostic**, but for the test deployment, it is mounted at the root of the `test-cardiaccrusade.dotson97.org` subdomain.
- Future changes to the deployment structure (e.g., adding environment variables) should be made in the `git-update-manifest` Tekton Task script.

## AI Agent Guidelines
1. **Committing Changes**: When asked to commit changes, always run `git status` to inspect each changed file. Ensure you clean up by removing any unneeded/temporary files and only add/commit the files that are necessary.
2. **Build Verification**: After making edits, always run an npm build (e.g. `npm run build` in the `client` directory) to verify that there are no compilation errors and ensure that the Dockerfile will successfully build in CI.
3. **Sandbox Limitations**: Note that the agent is running in an isolated sandbox. Actions that require external git credentials (like `git push`), an interactive local Docker daemon (`docker build`), or similar local system privileges will not work. Be sure to inform the user when these limits are encountered so they can perform the action themselves.
4. **Project Log**: After each commit, update the project notes with any changes made and any difficulties encountered so that future sessions can avoid those difficulties.

## Recent Changes & Learnings

### Session: Grid Generation & Google API Pagination
**Changes Made:**
1. **Grid UI:** Replaced the native Javascript `prompt()` with a custom React modal for grid size generation, as browsers silently block `prompt()` within complex React workflows.
2. **Geoman Listeners:** Modified `MapEvents.tsx` to handle `pm:create` events using `useRef` rather than putting dependencies in the `useEffect` array, preventing Leaflet-Geoman's listener dropping drawing events.
3. **Map UX:** Configured Geoman to instantly clear shape layers (`e.layer.remove()`) after yielding their bounds. Replaced the "Import by Area" Tool from `Circle` to `Rectangle`. Visually hid all default Geoman toolbar buttons (`drawRectangle: false`) to keep the interface clean while retaining programmatic drawing functionality.
4. **Grid Wipe Protocol:** Adjusted the generated grid endpoint to require user confirmation, then reliably wipe existing grids and decouple current assignment IDs from the database before replacement.
5. **Pagination Architecture:** Re-wrote Google API calls (`/api/locations/search` & `/api/locations/search-nearby`) to feature `while` loops that natively negotiate `nextPageToken` properties up to the database's `google_places_limit`. "Import by Area" API converted entirely to `searchText` employing `locationRestriction.rectangle` bounding constraints.

**Difficulties Encountered:**
- **Places API "New" Limitations:** The modern `searchNearby` API endpoint strictly defaults to a maximum 20 results and absolutely does not support pagination tokens. It also severely restricts multiple-category queries. 
- **Legacy Trade-offs:** Avoid Legacy Google API endpoints (`maps/api/place/nearbysearch/*`) due to loss of phone numbers and enforced 2-second timeout suspensions required between page tokens.
- **Solution:** Always utilize the **New `searchText`** endpoint which accepts `pageToken` and geographic limits (`locationRestriction`). This maintains response speed and robust metadata while simulating Area searches precisely.
- **React Effect Unmounting:** Integrating leaflet/geoman drawing controls straight into React `useEffect` structures creates fatal sync issues. Always decouple the active configuration into refs `useRef()` that safely proxy events to avoid detachments mid-draw!

### Session: Fixing Location Import & Geocoding Constraints
**Changes Made:**
1. **Assignments Table Deprecation Fix:** Updated the backend `confirm-import` route to query `grid_squares` instead of `assignments` when mapping bounds. The `assignments` table was previously dropped in favor of the new grid system, which caused "Import by Category" and "Import by Area" to fail with a `relation "assignments" does not exist` database error.
2. **Robust Geocoding Extraction:** Updated the autocomplete address extraction logic on the frontend (`Map.tsx`) to be universally compatible with the varying structures provided by the legacy Maps library, Google Places REST API, and modern `google.maps.places.Place` objects. This resolves a bug where coordinate properties were mapped to `undefined` during autocomplete selection, yielding a `null value in column "lat"` Postgres exception when users attempted to manually add a location.

**Difficulties Encountered:**
- The new `PlaceAutocompleteElement` can yield varying representations of a `Place` object depending on what libraries are loaded, sometimes providing `.location` as a `google.maps.LatLng` (with functions like `.lat()`) and sometimes providing properties (like `.latitude`). Added explicit checks for both functional and property-based coordinate structures to prevent `undefined` properties from skipping geocoding validation.

### Session: Removing Browser-Native Prompts & Fixing Bulk Deletion
**Changes Made:**
1. **Removed `window.confirm` Modal Blocks:** Removed all usages of native `window.confirm` dialogues across the Map component (including bulk delete, single delete, and grid generation warnings). Complex React state changes, combined with user preference settings, often cause browsers to silently block these native dialogues resulting in features "doing nothing". Replaced them with robust React state-driven modals.
2. **Delete All Locations:** Added a robust `POST /api/locations/bulk-delete-all` route to the backend. Added a `Delete All Locations` button to the frontend `Map.tsx` toolbar, heavily restricted by `user?.role === 'Application Administrator'`. Created an explicit warning modal requiring user confirmation before wiping the database.

**Difficulties Encountered:**
- **Silently Blocked Dialogues:** Features using `window.confirm` failed without console errors because the browser intercepted and auto-declined the native prompt. Always favor custom HTML/React modals for user confirmation rather than relying on `prompt()` or `confirm()`.

### Session: Resolving Foreign Key Restraints & Consolidating Google APIs
**Changes Made:**
1. **Audit Logs Cleanup**: All location deletion endpoints (`DELETE /api/locations/:id`, `POST /api/locations/bulk-delete`, `POST /api/locations/bulk-delete-all`) were updated to first query `DELETE FROM audit_logs` for matching `location_id` rows before attempting to drop the locations. This resolves `foreign key constraint` Postgres violations that previously aborted location deletion whenever a location's status had been altered and logged.
2. **Consolidating Geocoding APIs**: The `/api/locations/geocode` backend route was completely refactored to utilize the **Places API (New) `searchText`** endpoint instead of the legacy Geocoding API. This consolidates external dependencies so the application only requires a single enabled API in Google Cloud Console, preventing manual additions from failing with a `400 Bad Request` if the user hadn't manually enabled the separate legacy Geocoding API.

### Session: Implement Import from CSV Feature
**Changes Made:**
1. **Frontend CSV Parsing**: Integrated `papaparse` in `Map.tsx` to handle CSV file reading directly in the browser. Added strict logic to ensure headers either accurately define a `name,address` structure, a 6-column `name,address,phone,category,status,assignto` structure, or are omitted entirely (in which case it enforces column count validation). Added an `Application Administrator` restricted "Import from CSV" modal to guide the process.
2. **Backend CSV Processing**: Added `POST /api/locations/import-csv` to process bulk row uploads. The backend iteratively geocodes each address via Google Places API (reporting failures), checks the database to skip existing addresses, and dynamically creates missing `Volunteer` user profiles if an `assignto` name does not exist. Results, including failures and skips, are clearly aggregated and returned to the admin.

### Session: Implement Notes Field for Locations
**Changes Made:**
1. **Database Schema**: Added an `ALTER TABLE locations ADD COLUMN IF NOT EXISTS notes TEXT;` instruction to the backend `initDB` routine to ensure the field initializes automatically.
2. **CSV Import Compatibility**: Upgraded the `papaparse` CSV engine logic and text instructions to expect either 2 columns (`name, address`) or 7 columns (`name, address, phone, category, status, assignto, notes`). The backend `import-csv` route was also updated to extract the 7th column and push it to the new `notes` database field.
3. **Frontend Integration**: Plumbed the new `notes` field through the entire user interface. A multi-line textarea for notes was added to the "Manually Add" modal. Map marker Popups were updated to dynamically display an *editable* textarea for notes that saves automatically on blur. The `List` view was upgraded with a new column exclusively for rendering notes. Finally, `LocationDetails.tsx` (the "Details" button view) was updated with a dedicated "Update Notes" block to modify the text string. A new backend route `PATCH /api/locations/:id/notes` was created to support these dynamic updates.
4. **Duplicate Row Logic (Allowing Duplicates)**: The database `UNIQUE(name, address)` constraint on `locations` was dropped to support multiple markers at the same address. The CSV import route checks the database for existing matches. If a row is an *exact* match (every single metadata field matches, including notes and status), it ignores it. If *any* field differs, it inserts a brand new location row, effectively allowing duplicate geographic entries with differing notes or statuses.

### Session: UI Actions in List Tab, Multi-Select Grid Claiming, and Build Versioning
**Changes Made:**
1. **Create/Import Actions in List Tab**: Created a unified, reusable `CreateImportActions.tsx` component encapsulating all location import (by Category, by Area, and CSV) and creation ("Manually Add") UI and logic. Integrated this component into both `List.tsx` and `Map.tsx`, allowing users to perform import and manual location creation directly from the Locations List view. Updated routing state handling in `Map.tsx` so clicking "Import by Area" in the List view transitions seamlessly to drawing tools on the map.
2. **Volunteer Multi-Select Grid Claiming**: Replaced immediate single-click claiming for volunteers on the map with a multi-select mode. Added a "Claim/Unclaim Squares" toggle button that changes to "Save Claims" when active. In claiming mode, clicking squares toggles their selection in pending state with immediate visual feedback (color, opacity, weight). Clicking "Save Claims" batch-updates only modified grid ownerships concurrently using `Promise.all`. Removed popup alerts instructing volunteers to click "Claim/Unclaim Squares"; clicks on grid squares outside of claiming mode are now silently ignored. While in claiming mode (`isClaimingMode`), location markers are set to `interactive={false}` and have popups disabled so that clicking on a location pin passes through directly to the underlying grid square to claim or unclaim it.
3. **Build Version in Admin Gear Menu**: Statically defined `__APP_VERSION__` in `vite.config.ts` by executing `git log -1 --format=%cd --date=short` during build (with date fallback), generating a `yyyy-mm-dd` version string updated automatically on source code changes. Displayed the version prominently in the admin gear menu in `Navbar.tsx` (`⚙️ v2026-07-25`) as well as in `Settings.tsx` under Admin Controls and the page header.
4. **List View Enhancements**: In `List.tsx`, the "Assigned To" column header and table cells are now dynamically hidden when the user's role is `Volunteer`, keeping the view concise since volunteers only see their own assigned locations. In addition, the status field in the list view was converted from a static badge (which caused white-on-white text rendering due to CSS class mismatches) to an interactive `<select>` pulldown with dark readable font formatting. Users can now directly update location status from the list screen, triggering instant API updates and celebration confetti when set to a "Done" state.
5. **Mobile Layout Optimizations & Navbar Portal**: Optimized header responsiveness in `Navbar.tsx` and `index.css` so that on mobile devices, the top header row fits cleanly on a single line without wrapping. Removed the inline version date string next to the gear icon (retaining it inside `/settings`). For volunteers on the Map tab, removed the bulky card and explanation text above the map; instead, utilized `ReactDOM.createPortal` to render the button (shortened to `"Claim Squares"`) directly into the navigation tab bar (`<li id="navbar-actions">`) alongside Map, List, and Reporting.
6. **Mobile List View Margins & Padding**: Reduced container and card padding on mobile devices for the Locations List view (`.list-container` and `.list-card` in `index.css` and `List.tsx`) from the default `2rem` (32px) down to `0.25rem` (4px) and `0.5rem` (8px) respectively, and tightened table cell padding (`0.4rem 0.35rem`). This allows the list box and table to span almost the full width of mobile screens without excessive margins.

### Session: Enhancing the Reporting Dashboard
**Changes Made:**
1. **Reporting Metrics Bucketing**: Modified the `/api/reporting/metrics` SQL query in `server/index.js` to categorize location statuses into three semantic buckets: `Done` (locations with a status including "Done", "Already Has AED", or "Refused"), `Followup` (locations with "Follow-up", "Follow up", "In progress", "Engaged", etc.), and `Unvisited` ("Unvisited" or "Pending" locations).
2. **Reporting Dashboard UI**: Rewrote `client/src/pages/Reporting.tsx` to align with the new reporting columns (`Done`, `Followup`, `Unvisited`). Updated the progress bar graphic to map explicitly to `Done / Total`. Removed the `Role` column from the table.
3. **Hierarchical Team View**: Added an "Individual / Team" view mode slider to the Reporting dashboard. When "Individual" is selected, metrics are shown per individual directly. When "Team" is selected, the application dynamically aggregates and sums metrics for City Coordinators and Volunteer Leaders, rolling up all locations assigned to users lower in their hierarchy into their single row. Volunteer-level users are hidden from the table in Team view.

### Session: Local Development Environment Setup
**Changes Made:**
1. **Local Automation Script:** Created `start_local_dev.sh` to automate port forwarding (`kubectl port-forward`) to the Kubernetes test database (`cardiac-crusade-db`) and spin up the Node.js backend.
2. **Port Conflict Resolution:** Fixed `EADDRINUSE` errors on port `3000` by updating the local script to run the backend on an ephemeral random port (`32973`) instead.
3. **Vite Development Proxy:** Configured the Vite development server (`vite.config.ts`) with a `rewrite` proxy rule so frontend API calls to `/api/...` on `localhost:5173` are automatically proxied to `/cardiac-crusade/api/...` on the local Node.js backend.
4. **Router & API Basename Adjustments:** Updated `App.tsx` and `AuthContext.tsx` to conditionally utilize the root path (`/`) instead of `/cardiac-crusade/` when `import.meta.env.DEV` is true. This ensures the React Router matches correctly when testing the app at `http://localhost:5173/`.
5. **Git Hygiene:** Cleaned up unused test scripts (`test_import.cjs`, `update_db.js`) and added `*.csv` to `.gitignore`.

**Difficulties Encountered:**
- **Proxy and Route Prefix Mismatches:** The backend natively mounts all routes under `/cardiac-crusade` (`process.env.BASE_PATH` fallback). When we switched the frontend to use `/` locally, API requests hit the proxy as `/api/login` instead of `/cardiac-crusade/api/login`, resulting in 404s. **Solution:** Configured Vite's `server.proxy` with a `rewrite` rule to transparently prefix `/cardiac-crusade/` onto the URL before sending it to the backend.

### Session: Multi-Instance Deployment & Dynamic Map Centering
**Changes Made:**
1. **Dynamic Map Centering:** Added a `MapCenterUpdater` component to `Map.tsx` inside the `<MapContainer>` to fetch the `default_origin_city` from settings, geocode it using the Google Maps API, and dynamically update the map center with `map.setView()`. Previously, the initial map center was hardcoded to Lexington, KY.
2. **Tekton & ArgoCD Multi-Instance:** Updated the `git-update-manifest` Tekton script to generate `cardiaccrusadema-prod` manifests (alongside the original `cardiaccats.org` deployment). Created a new ArgoCD Application to manage deployment of this second instance independently.

**Difficulties Encountered:**
- **Leaflet MapContainer Initialization:** `MapContainer` in React-Leaflet does not react to changes in its `center` prop after the first render. Since `settings` load asynchronously, the map rendered with a default static center before the configured city was known. **Solution:** Injected a hidden child component that uses the `useMap()` hook and triggers `map.setView()` once the settings are loaded and geocoded.

### Session: Map Center Architecture Refactor
**Changes Made:**
1. **Coordinate-based Map Centering:** Refactored the application to expect raw coordinate strings (e.g., `38.0406, -84.5037`) instead of string-based city names for the map's default center. This completely removes the dependency on Google's async `Geocoder` API during the initial rendering cycle, preventing race conditions where the map crashes because it attempts to invoke the Google API before it has fully loaded.
2. **Settings Refactor:** Renamed the database settings key from `default_origin_city` to `default_map_center`. Updated the Admin Settings UI to reflect this change (`Default Map Center (Lat, Lng)`).
3. **Autocomplete Biasing:** Updated the `locationBias` configuration for the `PlaceAutocompleteElement` to natively construct a 50km `CircleLiteral` utilizing the new coordinate format, replacing the previous viewport configuration.

### Session: Import by Business Name
**Changes Made:**
1. **Backend Route (`/api/locations/search-by-name`):** Added a new endpoint in `server/index.js` that queries the Google Places API (New) `places:searchText` endpoint using `locationBias` around coordinates provided by the client (or falling back to `default_map_center`). Results are paginated up to `google_places_limit`. Extracted categories (`places.primaryTypeDisplayName`, `places.primaryType`, or `places.types[0]`) are formatted into clean human-readable titles. Results are deduplicated against existing database locations via `stringSimilarity.compareTwoStrings` on lowercase name and address.
2. **Frontend Map View (`Map.tsx`):** Added an "Import by Name" button to the map toolbar for administrators and coordinators. Tracks the active Leaflet map instance via `onMapReady` in `MapEvents` so searches automatically query around the live map center (`map.getCenter()`). Renders a candidate selection modal with search input, checkbox review list, category/text filter toolbar, "Select Filtered", "Deselect All", and "Confirm Import".
3. **Frontend Locations List View (`CreateImportActions.tsx`):** Added the same "Import by Name" action and review modal to the reusable `CreateImportActions` component on the Locations List view, automatically querying around the configured `default_map_center`.
4. **Auto-Assignment & Deduplication:** Confirmed imported locations are inserted as `Unvisited`, deduplicated, and automatically mapped into volunteer grid squares if they fall within an assigned grid.

### Session: Search Radius Parameter for Import by Name
**Changes Made:**
1. **Search Radius Parameter in Modal:** Added an editable "Search Radius (miles)" numeric input supporting decimal precision (`step="any"`, `min="0.1"`, `max="31"`) to the "Import by Business Name" modal in both `CreateImportActions.tsx` and `Map.tsx`.
2. **Default Map Radius Synchronization:** The radius input field automatically defaults to the `default_map_radius_miles` setting configured in Admin Settings (falling back to 5 miles if unconfigured).
3. **Strict Bounding Box (`locationRestriction.rectangle`):** Replaced Google Places API `locationBias` with `locationRestriction.rectangle` derived from the search coordinates and radius to strictly constrain Google Places search results to the target area.
4. **Server-Side Haversine Distance Filtering & Sorting:** Added precise Haversine distance calculations on the backend (`POST /api/locations/search-by-name`). Any place outside the exact circular radius is strictly filtered out, and results are returned sorted closest first with an attached `distance` property.
5. **Distance Badge in UI:** Candidate items in the modal display an inline distance badge (`(X.X mi away)`) next to the business name for user transparency.

**Difficulties Encountered:**
- **`locationBias` vs `locationRestriction`:** In Google Places API (New) `places:searchText`, `locationBias` is merely a soft ranking preference; Google will return businesses 10-30 miles away if they match the query well. In addition, `locationRestriction` only supports `rectangle` (passing `circle` triggers an API error). **Solution:** Inscribe the search circle inside a rectangular bounding box for `locationRestriction.rectangle`, then execute exact mathematical Haversine distance filtering on the server to discard any corners or out-of-bounds results.

### Session: Fix Candidate Results Display & Flexbox Collapse in Import Modals
**Changes Made:**
1. **Preventing Flexbox Height Collapse**: In both `CreateImportActions.tsx` and `Map.tsx`, candidate review list containers for "Import by Name", "Import by Category", and "Bulk Delete by Category" previously used `flex: 1` (`flex-basis: 0`) inside a modal container with `maxHeight: '80vh'` (indefinite `height: auto`). When more than a few results were returned (e.g. 19 results), the total content height exceeded `maxHeight`, triggering flex shrink algorithms that collapsed the scrollable container down to 0px height (hiding all candidates while the counter displayed "19 of 19 selected"). Replaced `flex: 1` with `flex: '1 1 auto'`, `minHeight: '180px'`, `maxHeight: '50vh'`, and `overflowY: 'auto'` to ensure the review list never collapses and cleanly scrolls.
2. **Filter State Reset & Feedback**: Added automatic state reset for filter query text and selected filter category whenever a new search is initiated, cancelled, or closed, avoiding stale filter selections hiding results from subsequent searches. Added an explicit empty-state message inside the list box when filter criteria match 0 results.
3. **Defensive Category Formatting**: Standardized `formatCategoryName` in `CreateImportActions.tsx` with type checks and error handling matching `Map.tsx`.

**Difficulties Encountered:**
- **CSS Flexbox `flex: 1` Negative Free Space Trap:** In a column flex container whose height is constrained only by `max-height`, any flex item styled with `flex: 1` has `flex-basis: 0%` and `min-height: 0` (via `overflow: auto`). When a query returned few items (content < `max-height`), the container did not constrain and items remained visible. But as soon as content exceeded `max-height` (such as 19 results totaling ~1700px), the browser applied all negative free space to the only shrinkable item (`flex-shrink: 1`), shrinking the list container to 0px. **Solution:** Always enforce an explicit `minHeight` (e.g., `180px`) and `maxHeight` (`50vh`) with `flex: '1 1 auto'` so scrollable list children are strictly bounded and cannot collapse.

### Session: Substring Matching & Multi-Page Collection for Import by Name
**Changes Made:**
1. **Strict Name Substring Matching**: Implemented `matchesSearchQuery` in `server/index.js` to strictly enforce that returned Google Places candidates have the user's search query as a case-insensitive substring in their business name. Includes normalization for apostrophes, punctuation, and extra whitespace so queries like "whole" match "Whole Foods Market" or "Whole Therapy", while "whole foods" matches "Whole Foods Market" or "The Whole Foods" but excludes unrelated supermarkets like "Trader Joe's" or "Kroger" that Google returned merely through semantic association.
2. **Multi-Page Candidate Collection**: Refactored the pagination loop in `/api/locations/search-by-name` to continue requesting subsequent Google Places pages (up to 3 pages / 60 places max) until `candidates.length >= targetLimit` or no more pages exist. Previously, the loop exited as soon as 20 raw Google places were fetched on page 1, which caused businesses ranked on subsequent pages (such as "Whole Foods" when searching for "whole") to never be retrieved.

**Difficulties Encountered:**
- **Google Places Semantic Keyword Overreach:** Google's `places:searchText` endpoint returns businesses based on broad keyword and category associations (e.g. searching "whole foods" returns any grocery store). In addition, semantic matches on page 1 frequently displace actual exact-name matches to page 2 or 3. **Solution:** Always fetch Google pages in full 20-place chunks and continue paginating through `nextPageToken` until `targetLimit` *matching* candidate places are accumulated, filtering out non-substring semantic results at each page step.

### Session: Volunteer Self Sign-Up with Passkey & Password
**Changes Made:**
1. **Backend Sign-Up Route (`POST /api/signup`)**: Implemented a public registration endpoint in `server/index.js` supported by helper functions in `server/signup-helpers.js`. Validates email presence/format and optional password (minimum 8 characters; hashes via bcrypt). If passkey-only is selected, stores `password_hash = NULL`.
2. **Dynamic Hierarchy Auto-Assignment**: Automatically queries `SELECT id FROM users WHERE role = 'City Coordinator' ORDER BY id ASC LIMIT 1`, falling back to `role = 'Application Administrator'` if no City Coordinator exists yet. Assigns the newly registered user to the `Volunteer` role with `roll_up_to_id` pointing to the resolved coordinator.
3. **Session Issuance & Auto-Login**: Signs a JWT cookie (`token`) on successful account creation, immediately authenticating the user and returning the user object.
4. **React Sign-Up Page (`client/src/pages/Signup.tsx`)**:
   - **Step 1 (Form)**: Prompts user for Full Name, Email, Password, and Confirm Password, with an optional "Sign up with Passkey only (no password)" checkbox.
   - **Step 2 (Passkey Prompt)**: Prompts user: *"Would you like to create a passkey for faster and more secure sign-ins with Face ID, Touch ID, or your device lock?"* with [Create Passkey] and [Skip for Now] actions. Seamlessly executes WebAuthn `startRegistration` and `register-verify`.
   - On completion or skip, navigates directly to the volunteer dashboard (`/map`).
5. **Entry Point on Login Screen (`Login.tsx`)**: Added a clear *"Don't have an account? Sign Up"* link beneath the login card leading to `/signup`.
6. **Unit Tests**: Created `server/test/signup-helper.test.js` covering `determineRollUpId` coordinator fallbacks and `validateSignupPayload` edge cases (normalizing emails, short passwords, passkey-only signup).

### Session: User Sign-in Tracking & Hierarchy UI Adjustments
**Changes Made:**
1. **Database Schema Migration**: Added idempotent migration logic in `server/index.js` `initDB()` to add `last_login TIMESTAMP WITH TIME ZONE` (nullable) and `created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP` to the `users` table.
2. **Authentication Updates**: Updated both password login (`POST /api/login`) and FIDO2 WebAuthn login verification (`POST /api/auth/fido2/login-verify`) to update `last_login = CURRENT_TIMESTAMP` on successful login.
3. **User Management API**: Updated `GET /api/users` across all three supervisor roles (Application Administrator, City Coordinator, Volunteer leader) to select `u.last_login` and `u.created_at`.
4. **User Management UI (`Users.tsx`)**: Updated `interface User` to include `last_login`. Added a `formatDateTime` helper to render human-readable timestamps (e.g., `Oct 26, 2026, 10:14 PM`) and `Never` if `last_login` is null. Renamed section header from "User Hierarchy" to "Users". Removed the "Created" column to keep the table compact and ensure the "Edit" action button remains easily accessible without horizontal clipping. Wrapped table in a responsive horizontally-scrollable container.

### Session: Login Screen Rich Content & Picture Management
**Changes Made:**
1. **PostgreSQL Image Storage**: Added `uploaded_images` table (`id SERIAL PRIMARY KEY, filename VARCHAR, mime_type VARCHAR, data BYTEA, created_at TIMESTAMPTZ`) in `server/index.js` `initDB()`. This stores uploaded images directly in the database so they persist across Kubernetes pod redeployments and are automatically included in DB backups without requiring a local PVC on the ephemeral app container.
2. **Backend Image Upload & Streaming Endpoints**:
   - `POST /api/settings/images`: Authenticated admin-only endpoint. Validates image MIME types (PNG, JPEG, WebP, GIF, SVG) and max size (up to 5MB) using `validateImageUpload` in `server/media-helpers.js`. Inserts binary `BYTEA` into `uploaded_images` and returns `{ url: 'api/media/:id', id }`.
   - `GET /api/media/:id`: Public image streaming endpoint with long cache headers (`Cache-Control: public, max-age=86400`) and inline `Content-Disposition`.
   - `GET /api/public-settings`: Public unauthenticated endpoint returning `{ login_page_content }` for login screen rendering.
   - Raised Express JSON body parser limit to `10mb` (`app.use(express.json({ limit: '10mb' }))`) to accommodate image uploads.
3. **Frontend WYSIWYG Editor (`RichTextEditor.tsx`)**:
   - Built a React 19 contentEditable WYSIWYG editor using `lucide-react` icons for Bold, Italic, Underline, Headings (H1/H2/H3/P), Lists, Alignment, Links, Undo/Redo, and Picture Upload.
   - Picture upload: Automatically uploads selected image files to `api/settings/images` and embeds `<img>` tags at the cursor.
   - Image controls: Clicking on an embedded image reveals resizing (100%, Medium 260px, Small 140px), alignment (Center, Left), and image deletion controls.
   - Live Login Preview tab: Allows administrators to instantly preview how the content and graphics will render below the login card before saving.
4. **Admin Settings Integration (`Settings.tsx`)**:
   - Added a full-width "Login Screen Rich Content & Pictures" card under Admin Controls.
   - Fetches and saves `login_page_content` through settings endpoints with a dedicated save button and sync with `handleSaveAdminSettings`.
5. **Login Page Display (`Login.tsx`)**:
   - Calls `GET /api/public-settings` on mount and dynamically renders `login_page_content` in a centered responsive card below the login box.
   - Sanitizes scripts and dangerous inline event handlers (`onload`, `onerror`) to prevent XSS.
   - Formatted images responsively (`max-width: 100%`) with clean margins and typography.
6. **Unit Tests**:
   - Created `server/test/media-helpers.test.js` validating image size limits, supported MIME types, base64 data URL stripping, and filename sanitization.

**Difficulties Encountered:**
- **Ephemeral App Container Storage**: In the k3s GitOps deployment, only PostgreSQL mounts a PersistentVolumeClaim (`cardiac-crusade-db-pvc`); the application pod has an ephemeral container filesystem. Storing uploaded images on disk would cause them to vanish upon any pod rollout. **Solution:** Images are stored directly in PostgreSQL as `BYTEA` records in `uploaded_images` and streamed via `/api/media/:id`.
- **Express JSON Body Parser Default Limit**: Express defaults `express.json()` to a 100kb limit, which throws `413 PayloadTooLargeError` when uploading multi-megabyte base64 images. **Solution:** Configured `express.json({ limit: '10mb' })` and `express.urlencoded({ extended: true, limit: '10mb' })`.

### Session: Coordinate-Based Category Search & Google Places API Parameters
**Changes Made:**
1. **Backend Category Search Coordinate Support**: Updated `POST /api/locations/search` in `server/index.js` to parse whether `city` contains comma-separated latitude and longitude coordinates. If coordinates are detected, `textQuery` is set to simply the `category` (avoiding the failure mode of `${category} in lat, lng`), and a strict bounding box rectangle (`locationRestriction.rectangle`) is derived from `radiusMiles` (defaulting to `settings.default_map_radius_miles` or 5 miles) to strictly constrain results to the local area. If a city name (like "Lexington, KY") is provided, it continues using natural language `${category} in ${city}` without geographic restrictions.
2. **Haversine Distance Filtering & Sorting**: Hoisted the `haversineDistanceMiles` calculation to a shared helper in `server/index.js`. Places returned within the bounding box are verified against the circular search radius, annotated with a `distance` property (miles), and sorted closest-first.
3. **Enhanced Google Places Field Mask & Error Handling**: Added `places.types,places.primaryType,places.primaryTypeDisplayName` to `X-Goog-FieldMask` in `/api/locations/search` and added detailed error logging and status handling for `PERMISSION_DENIED`.
4. **Frontend Search Radius Parameter & Distance Badge**: Added an editable "Search Radius (miles)" input (defaulting to `default_map_radius_miles`) to the "Import by Category" modal in both `CreateImportActions.tsx` and `Map.tsx`. Candidate results display an inline distance badge (`(X.X mi away)`) when distance is available. Synchronized `importLocation` with `default_map_center` on initial load in `Map.tsx`.

**Difficulties Encountered:**
- **Google Places Text Search Coordinate Handling**: Google Places API (New) `places:searchText` treats latitude/longitude strings in `textQuery` as literal keyword search tokens. Finding no venue with that text, it strips the coordinates and defaults to unconstrained IP-based biasing (returning California venues). By detecting coordinates and transferring them to `locationRestriction.rectangle` while sending clean category text in `textQuery`, searches around GPS coordinates reliably return local results.

### Session: Password Settings - Typo Prevention Assistance (Issue #8)
**Changes Made:**
1. **Password Change Validation Helper**: Created `client/src/utils/password-validation.ts` to centralize validation for password changes: enforces non-empty current password, minimum length of 8 characters for new password, and matching confirmation password. Added unit tests in `client/src/utils/password-validation.test.js`.
2. **Password Visibility Toggles**: Added independent show/hide visibility toggles (`Eye` / `EyeOff` from `lucide-react`) to all three password fields in `Settings.tsx` (Current Password, New Password, Confirm New Password).
3. **Confirm New Password Field**: Added a "Confirm New Password" field to the Security card in `Settings.tsx` with client-side match validation to prevent accidental typos when updating passwords.
4. **Password Manager Autocomplete Attributes**: Added standard `autoComplete="current-password"`, `autoComplete="new-password"`, and standard `id`/`name` attributes (`current-password`, `new-password`, `confirm-new-password`) to ensure full compatibility with password managers (1Password, Bitwarden, Apple Keychain, Google Password Manager).
5. **CSS Styling**: Added `.password-input-wrapper` and `.password-toggle-btn` classes to `client/src/index.css` for clean relative positioning and accessible toggle button styling.
6. **Signup Page Password Visibility & Attributes**: Added independent show/hide visibility toggles (`Eye` / `EyeOff` from `lucide-react`) to the Password and Confirm Password fields in `Signup.tsx`, along with standard `autoComplete="new-password"` and matching `id`/`name` attributes for password manager compatibility.

**Difficulties Encountered:**
- None. Tested via Node's test runner and verified clean compilation with `npm run build --prefix client`.

### Multi-Instance Deployment Playbook
When spinning up a new instance of the application for a new region/domain, **always consult `docs/playbooks/new-site-deployment.md`**. It documents the complete process for patching Tekton, provisioning ArgoCD, generating TLS certificates via `acme.sh`, securing the admin account, cloning API keys, and setting dynamic map coordinates!



### Session: Internal Feedback Log & Configurable SMTP Notifications (Issue #7)
**Changes Made:**
1. **Database Schema & Settings Defaults**: Added a `feedback` table (`id`, `user_id`, `user_email`, `user_name`, `message`, `status`, `email_sent`, `email_error`, `created_at`) and seeded default SMTP settings (`smtp_host` defaulting to `192.168.205.12`, `smtp_port` defaulting to `25`, `smtp_from`, `smtp_user`, `smtp_pass`) in `server/index.js` `initDB()`.
2. **Backend Feedback Module**: Created `server/feedback-helpers.js` and `server/feedback-routes.js` with `GET /api/feedback` (all entries for `Application Administrator`, own entries for other users), `POST /api/feedback` (persists to `feedback` and sends email via `nodemailer` to all `Application Administrator` users, recording `email_sent` / `email_error` without failing the request if SMTP is unreachable), and `PATCH /api/feedback/:id` (admin status toggle between `New` and `Reviewed`). Filtered `smtp_*` keys out of `GET /api/settings` for non-admin users.
3. **Frontend Feedback Page & Navigation**: Added a `?` (`HelpCircle`) icon next to the `⚙️` Settings icon in `Navbar.tsx` linking to `/feedback`. Created `client/src/pages/Feedback.tsx` with a free-form feedback form and a history view (full internal log with email delivery status and review toggle for admins; own submissions for regular users), and wired `/feedback` in `client/src/App.tsx`.
4. **Admin SMTP Settings**: Added Email Server (SMTP) configuration inputs (`smtp_host`, `smtp_port`, `smtp_from`, `smtp_user`, `smtp_pass`) to the Admin Controls card in `client/src/pages/Settings.tsx`.
5. **Testing**: Added unit tests in `server/test/feedback-routes.test.js` covering message validation, SMTP config defaults/overrides, email delivery success/failure fallback, role-scoped `GET /api/feedback`, and admin-only `PATCH /api/feedback/:id`.

### Session: Configurable Public Info Page (/info)
**Changes Made:**
1. **Backend Route & Settings**: Seeded `info_page_html` (default `''`) in `initDB()` in `server/index.js`, filtered it out of `GET /api/settings` for non-admin users, and added `GET /info` on `mainRouter` (before static/SPA fallback) to serve `info_page_html` from PostgreSQL (or 404 if unconfigured).
2. **Admin Settings UI**: Added a **Public Info Page (/info)** card in `client/src/pages/Settings.tsx` for Application Administrators with `.html` file upload, raw HTML textarea, preview link (`info`), and Save/Clear actions.

**Difficulties Encountered:**
- None. Verified with `npm run build` in `client/` and `node --check server/index.js`.

