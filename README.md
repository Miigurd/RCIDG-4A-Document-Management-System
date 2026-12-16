# Document Management System

The React interface and Express API run together on port 5000 in the standard Windows deployment.

## Run this local copy

Run `npm run start:local` from the development checkout and open the printed `http://localhost:5000` URL. The server binds to `127.0.0.1` and compiles the frontend on startup. Saving frontend files rebuilds the page, and saving server code restarts the API. Set `DMS_DEV_PORT` if you need a different local port. Use separate development data and credentials from the deployed server.

## DMS Assistant pilot

`npm run start:local` enables the assistant by default. Other hosts can opt in individually by setting `DMS_ASSISTANT_ENABLED=true` in the server environment and restarting the host. Set it to `false` to disable it even during local development. Rebuild the React frontend when upgrading an existing host, then reload clients. The office profile controls the launcher and the API independently checks the host setting.

Sign in and select **DMS Assistant** in the lower right. Try “How many records arrived today?”, “Ilista ang mga pending na dokumento”, or “Status of” followed by a full MC or section control number. Use **Help** as a question for more examples. Results cover all records accessible to your account regardless of the current table filters. Counts include all matches. Up to ten record references can be expanded for a fresh read-only preview. Narrow broad searches by section, status or date. Dates use Asia/Manila and weeks start on Monday.

- MC and VIEWER use the same master-list read scope as the records API. SECTION users can query only their assigned sections. The assistant cannot change records or permissions, send messages or read attachment contents. No AI runtime, model or external service is used.
- The panel keeps the last 20 exchanges in memory and clears them on logout. **Clear** resets the local conversation. A pending clarification can be used once within five minutes by the same account and session. The server retains only the required follow-up context in memory and queries accessible rows again on each request.
- The existing security event log records the account, time and response category. Questions and answers are excluded. A separate assistant screen or chat archive is not required.
- Run `npm --prefix server test`, `npm test -- --watchAll=false --runInBand`, and `node scripts/check-dms-assistant.cjs` from the project root for API, UI and synthetic language tests. The benchmark uses small synthetic tables. Confirm performance on representative nonproduction data before enabling an office.

## Set up a fresh checkout

Use Node.js 22 and npm. Run these commands from the repository root in PowerShell.

```powershell
npm ci
npm ci --prefix server
Copy-Item server/.env.example server/.env
node -p "require('node:crypto').randomBytes(32).toString('hex')"
node -p "require('node:crypto').randomBytes(32).toString('base64')"
```

Set `JWT_SECRET` to the generated hex value and `DMS_TOTP_KEY` to the generated base64 value in `server/.env`. Keep the authenticator encryption key stable and back it up securely alongside your deployment secrets. Use an existing installation's configuration when restoring its data. The example uses SQLite. To use PostgreSQL, set `DB_MODE=postgres` and the `PG_*` connection settings. Configure `ALLOWED_ORIGINS` for the addresses used by clients.

## HTTP over ZeroTier

For an IP-based host, build the frontend with `npm run build`. Set the following in `server/.env` alongside the installation's keys, absolute data paths, and Windows recovery identities. Replace the example address and office with the assigned values.

```dotenv
DMS_NETWORK_MODE=zerotier-http
DMS_BIND_HOST=172.24.244.10
PORT=5000
DMS_OFFICE_ID=batangas
DB_MODE=sqlite
DMS_DATA_MODE=upgrade
```

Choose `fresh` for first creation, then switch to `upgrade` for subsequent starts. Use `restore` for a move. Both restore and upgrade require a populated SQLite file with DMS records and users tables. Stop both hosts before copying the database, matching WAL if present, and complete uploads directory. Restore the original DMS_TOTP_KEY for enrolled users.

Run `node server/index.js` from the repository root. The host prints its HTTP URL after startup. The API and Socket.IO use the assigned IP and port as their browser origin. Open `/config/office` on that host and verify its office ID, display name and feature flags.

## Office setup and targeted updates

Use the same build for all six offices. Enter the ID in the installer’s first configuration prompt or set `DMS_OFFICE_ID` for a source deployment.

| Office | ID | Display name |
| --- | --- | --- |
| Headquarters | hq | RCIDG 4A |
| Cavite | cavite | PCIDT - CAVITE |
| Laguna | laguna | PCIDT - LAGUNA |
| Batangas | batangas | PCIDT - BATANGAS |
| Rizal | rizal | PCIDT - RIZAL |
| Quezon | quezon | PCIDT - QUEZON |

An upgrade keeps the saved office ID. Verify the ID before deploying, especially on HQ hosts that previously used a provincial ID. An unset ID outside ZeroTier HTTP now displays DMS and receives only shared features. ZeroTier HTTP requires an ID.

For maintainers implementing a province-only change:

1. Add a rule in `server/lib/officePolicy.js`. For example, `customReport: ['batangas']` enables a future report only for Batangas. Use `true` for a shared feature.
2. Check the resolved flag in the UI and guard its API with `requireOfficeFeature(config.office, 'customReport')` alongside authentication and role checks. Keep the existing behavior for all other offices. Use the same server flag for any background work or data changes specific to that office.
3. Test the enabled office and at least one excluded office with the same build. Check the profile, screen and direct API response. Confirm excluded offices retain their previous workflow and receive HTTP 403 for the restricted endpoint.
4. Build one installer. After each upgrade restart DMS, reload the browser and verify the saved office ID and flags. All offices receive the code. Only enabled offices should use the new behavior.

If the original authenticator key is lost, check the source host and its matching backup. An accessible MC can reactivate affected users. If every MC is locked out and owner recovery reports another enrolled MC, keep the restored host offline and refer the case to the DMS administrator with the backup reference and error. Preserve the original database for recovery.

## ZeroTier-only HTTPS deployment

Authorize the DMS server and client computers on the private ZeroTier network. Assign the server a stable managed IPv4 address. Resolve a private DNS hostname to that managed address using internal DNS or a client hosts entry. Use a certificate whose subject alternative name covers the hostname and whose issuer is trusted by each client. A private CA can issue this certificate with no public domain registration. Install its public trust certificate on the authorized clients through your organization’s approved process. Configure the final hostname before sending production invitations.

On the server, put the certificate chain and private key in the ignored `server/tls` directory and restrict private key access to the service identity. Set the following in `server/.env`, replacing the example hostname and IP with the actual values.

```dotenv
PORT=5000
DMS_NETWORK_MODE=zerotier
DMS_BIND_HOST=172.24.244.10
DMS_ORIGIN=https://dms.example.test:5000
DMS_TLS_CERT=./tls/fullchain.pem
DMS_TLS_KEY=./tls/privkey.pem
```

On Windows, run the firewall script from an elevated PowerShell on the server, using the same address and port. It scopes the inbound rule to the selected ZeroTier interface and retires the old broad DMS ZeroTier rule. Stop any legacy DMS listener before switching the deployment.

```powershell
.\scripts\windows\enable-zerotier-access.ps1 -Address 172.24.244.10 -Port 5000
npm run build
npm run start:zerotier
```

Deployment startup requires a local ZeroTier interface with the configured IP and a matching TLS certificate and key. It serves the frontend and API on that one IP over HTTPS and uses the configured HTTPS origin for browser requests. From an authorized client, check that the hostname loads with a trusted certificate before activating `admin`. Verify the DMS port is unreachable over the office LAN and from an off-network client.

### Browser-trusted certificate for ZeroTier clients

Use a subdomain such as `dms.example.com` under a domain the organization controls. In the DNS resolver used by ZeroTier clients, point that hostname’s A record to the server’s stable ZeroTier IPv4 address. Configure that resolver through ZeroTier Managed DNS and enable managed DNS on authorized clients.

Issue the certificate using ACME DNS-01. The ACME client creates a public TXT record at `_acme-challenge.dms.example.com` to prove domain control. The DMS can remain reachable only over ZeroTier because certificate validation uses DNS. Use an ACME client that supports your DNS provider and configure automatic renewal with credentials restricted to the validation record or a delegated validation zone.

On the server, install the renewed certificate chain and key at the configured PEM paths and restart the DMS so it loads the new certificate. Set `DMS_ORIGIN` to the permanent HTTPS URL before activating production accounts. From a ZeroTier client with a standard browser trust store, check that the hostname resolves to the managed IP, the certificate is accepted, and authenticator-app sign-in works. From a client outside ZeroTier, check that the DMS connection fails.

The development hostname and its temporary CA can stay in use for the pilot. Staff using the permanent URL rely on the browser’s existing public CA trust.

## Account rollout and recovery

Set `NODE_ENV=production` for an operational installation. Before upgrading, back up the database and identify the existing MC accounts. Restrict host access, database credentials and deployment configuration to authorized staff. Set `DMS_ORIGIN` to the exact HTTPS origin employees open, and include that origin in `ALLOWED_ORIGINS`. Local development supports localhost on ports 3000 and 5000. Update `DMS_ORIGIN` if you change the public address.

### Authenticator setup and account recovery

Each account has one active session per running DMS server. There is no idle timeout. Any open live connection keeps the session reserved, and the browser also sends a heartbeat every 30 seconds. Use **Logout** before leaving a shared computer.

As soon as the server detects that the last live connection has closed, another device can sign in with the usual credentials and authenticator if required. An abrupt power or network loss can take a few seconds to detect. Only a successful new sign-in invalidates the disconnected session. If nobody signs in, the original browser can reconnect while it still holds its credential. A new login reserves the account for up to five seconds while its first connection opens to prevent simultaneous sign-ins. This protection ends when the first connection opens.

Stopping or restarting DMS ends the session. After an abrupt shutdown, a disconnected browser may still display its last screen until it can contact the server. An offline logout closes the local session immediately and retries server revocation when the app reconnects or reopens.

DMS keeps the credential in memory. Open tabs can share it through a shared worker. A refresh or reopening DMS can require sign-in if the browser has discarded all DMS pages or stopped the worker. After a PC restart, reopening the same DMS address in the original browser profile can release the previous session immediately if site data is intact and the shared worker is supported. The value retained on disk can only release the prior session. Account security and permission changes can still revoke access.

- MC accounts require an authenticator. Section staff can enroll or select **Continue Without Authenticator**. Viewers sign in with a password. Promoting an account without an authenticator to MC requires activation.
- Section staff can manage **Authenticator** in the sidebar. Enabling it requires their password and a code from the new authenticator. Disabling it requires their password and a code from the enrolled authenticator. Either change signs the user out.
- From **Recover Account**, MC and section users can select **Reset Password** with a fresh code from their enrolled authenticator. **Set Up or Replace Authenticator** requires the current password and confirmation from the new app. Anyone with the password can replace the authenticator, including for an MC account. Completing either action ends existing sessions.
- If neither credential is available, including when a password-only user forgets their password, an MC verifies their identity and selects **User Management** > **Reactivate Account** > **Confirm Reactivation**. This signs the user out, clears their credentials and puts the account in **Pending Activation**. The user enters the 30-minute activation code under **Activate Account**, chooses a password and completes the setup for their role. If the code expires, use **Reissue Activation Code**.
- Deliver codes directly to the verified user, in person or through a verified agency-approved channel. MC manages invitations and code reissues from **User Management**. Users who can sign in can change their password from the dashboard. Security events are stored in `security_events` separately from the document audit history.

### Last MC lockout

If the last available MC is locked out, configure `DMS_SYSTEM_OWNER` in the server's local configuration with the owner's OS identity as returned by `whoami` on Windows. Run the following from the repository root on the administrative host under that OS identity, with the installation's database configuration.

```powershell
node server/scripts/account-officer.js owner-reactivate "MC username" "approved-case-reference"
```

The command requires an enabled MC account and checks whether another enabled, enrolled MC account is available. It records the owner identity and case reference and displays a 30-minute activation code. Use **Activate Account** to finish. If the code expires, the owner can run the command again.

### First installation and existing accounts

On an empty installation, an OS identity listed in `DMS_RECOVERY_OFFICERS` can run `node server/scripts/account-officer.js bootstrap "First MC"`. Bootstrap requires a database with zero MC accounts. With **Set Up First MC Account**, enter the MC username and press Enter. Give the 30-minute activation code privately to the verified MC. DMS records the operator and the new username in the audit log.

Production startup retires shipped default passwords. MC accounts without an authenticator require activation. Staff with an activated account and an individually chosen password can continue using their password after a restart. Upgrades preserve unexpired activation codes. For pending accounts, use **Reissue Activation Code**. Shipped default passwords are rejected during setup and password changes. Only isolated tests and development installations explicitly configured with `DMS_SEED_DEMO_USERS=true` create demo users.

## Project layout

| Directory | Contents |
| --- | --- |
| `src/` | React application, components, hooks, styles, imported artwork and UI tests |
| `public/` | HTML template, browser icons, web manifest and public assets |
| `server/` | API entry point, database adapters, account initialization and backend package |
| `server/__tests__/` | API tests using disposable SQLite databases and upload directories |
| `server/scripts/` | Database maintenance utilities and Socket.IO connection check |
| `desktop/` | Electron main process |
| `scripts/` | CSV import client and Windows launch, setup, update and network utilities |

Use **Add New File** in either record form to choose one or more PDF or DOCX files. Repeat to append more. Each file has its own size limit (50 MB by default, configured with `MAX_FILE_SIZE_MB`). Removing a saved attachment takes effect when you save the edit. Use **Undo** before saving to keep it. Deleting a record also deletes its attachments.

In **Add New Record** and **Edit Record**, complete **Referred to** and **Date Referred** together. If you enter **Action Taken**, **Concerned Units** or **Date Sent**, complete all three. Either group may be left entirely blank. For older records with incomplete groups, complete or clear those groups before saving an edit.

Open a record to view its attachments. The standard and expanded tables show only the subject in the Subject column. You can still search by filename. Older attachments display their stored filenames. CSV, Excel and PDF exports list filenames and do not contain the file contents.

The server reads its configuration from `server/.env`. Its default record store is `server/data/dms.sqlite`, and documents live in `server/uploads/`. These files stay local. Back up the database and uploads together. Use a SQLite online backup or stop the server before taking a filesystem copy.

## Testing and desktop packaging

```powershell
npm test -- --watchAll=false --runInBand
npm --prefix server test
npm run electron-dev
npm run dist
```

The desktop app uses Electron's per-user data directory. A Windows distribution built from a populated backend carries its local configuration, database and uploads for first launch. Use a clean, separately configured backend when preparing a distribution for another installation. Stop the backend before packaging a populated database.

Windows update scripts pull from `origin/main`. Configure the intended remote before using those scripts. Running the setup or shortcut scripts explicitly selects this installation for that workflow.

### Inno Setup installer for a Windows ZeroTier host

On the x64 Windows build machine, install Node.js 22, PowerShell 7, and Inno Setup, then run:

```powershell
npm ci
npm run dist:host
```

The output is `release\<version>\DMS-Host-Setup-v<version>-x64.exe`, using the version in the root `package.json`. The build downloads the pinned Windows x64 Node.js runtime and checks its SHA-256 hash before staging it with the compiled frontend and locked server dependencies. The package excludes the build machine's configuration, database, and uploads.

For deployment, download the versioned Windows installer from [GitHub Releases](https://github.com/Miigurd/RCIDG-4A-Document-Management-System/releases). Pulling the repository updates source files only. Compare the installer’s SHA-256 with the release notes before running it. For version 0.3.1, run `Get-FileHash .\DMS-Host-Setup-v0.3.1-x64.exe -Algorithm SHA256` in the download folder.

On the destination host, join the private ZeroTier network and install DMS under the Windows account that will run it. In the **DMS Host** (older installations may retain the previous folder name) Start menu folder, run **Configure ZeroTier Address**. On first setup, select the office, choose fresh or restore, and confirm the Windows owner and bootstrap officers. Enter the host's assigned ZeroTier IPv4 address. Subsequent runs of the configuration shortcut update the address. If adopting a legacy profile with no office ID, select the office and use restore mode to retain the existing database and keys.

For a move, stop both hosts and copy the SQLite database, its matching WAL if present, and the complete uploads folder before starting DMS. Keep the source authenticator key in `host.json` if there are enrolled accounts. Run **Start DMS Host** and leave its window open while serving users. The launcher serves HTTP on port 5000 over the selected ZeroTier interface. For the HTTPS deployment, use the hostname and certificate procedure above.

If Windows Firewall blocks other ZeroTier devices, run the installed `enable-zerotier-access.ps1` from an elevated PowerShell with `-Address <host ZeroTier IPv4>`. Clients join ZeroTier and open the URL printed by the host. They do not install DMS or Node.js.

For an empty database, use **Set Up First MC Account** to issue the initial activation code, then use **Activate Account** in the browser. The installer keeps `host.json`, the SQLite database, and uploads under `%LOCALAPPDATA%\RCIDG-4A-DMS-Host`. Keep that folder backed up securely and retain its original authenticator key when restoring an enrolled database. Back up SQLite with the server stopped or with an online backup. Close the host window before installing an update.
