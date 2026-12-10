# Document Management System

The React interface and Express API run together on port 5000 in the standard Windows deployment.

## Run this local copy

Open `scripts/windows/start-dms-production.bat` or run `npm run start:live` from the repository root on Windows. Open the printed Local URL on the server. For agency workstations, publish the DMS through the agency HTTPS reverse proxy and use its configured WebAuthn origin. The port comes from `PORT` in `server/.env` and defaults to 5000.

The Windows launcher displays the browser URL and opens a separate DMS Production server window. Keep the server window open. With both dependency trees installed, the server compiles the frontend on startup. Saving a React, CSS, or public asset change automatically rebuilds the frontend and reloads open pages after a successful compile. Saving server code restarts the API. For a deployment that serves a fixed build, use the build and start commands below.

## Set up a fresh checkout

Use Node.js 22 and npm. Run these commands from the repository root in PowerShell.

```powershell
npm ci
npm ci --prefix server
Copy-Item server/.env.example server/.env
node -p "require('node:crypto').randomBytes(32).toString('hex')"
```

Set `JWT_SECRET` in `server/.env` to the generated value. Use an existing installation's configuration when restoring its data. The example uses SQLite. To use PostgreSQL, set `DB_MODE=postgres` and the `PG_*` connection settings. Configure `ALLOWED_ORIGINS` for the addresses used by clients.

```powershell
npm run build
npm --prefix server start
```

For development, start the backend with `npm --prefix server start` and run `npm start` in a second terminal. The development server forwards API requests to port 5000.

## HTTPS for network access

Use one agency DNS hostname for enrollment and sign-in. Point it at the DMS server or HTTPS reverse proxy. Use a certificate whose subject alternative name covers the hostname and whose issuing authority is trusted by each client. Configure the hostname before enrolling security keys.

For direct HTTPS, set the following in `server/.env`. Put the PEM certificate chain and key in the ignored `server/tls` directory and restrict access to the key to the service identity. Replace the example hostname and port with the address users will open.

```dotenv
PORT=5000
WEBAUTHN_ORIGIN=https://dms.example.gov:5000
ALLOWED_ORIGINS=https://dms.example.gov:5000
DMS_TLS_CERT=./tls/fullchain.pem
DMS_TLS_KEY=./tls/privkey.pem
```

For a reverse proxy on the same host, set `DMS_BIND_HOST=127.0.0.1`, leave both TLS paths empty, and set `WEBAUTHN_ORIGIN` and `ALLOWED_ORIGINS` to the proxy's HTTPS address. Forward the site, API, and Socket.IO requests to the backend and enable WebSocket upgrades. Keep the backend port local. For direct HTTPS, allow the configured port from the approved client network only.

## Account rollout and recovery

Set `NODE_ENV=production` for an operational installation. Before upgrade, back up the database, identify the existing MC accounts and designate two agency IT recovery officers with separate OS accounts. Restrict host access, database credentials and deployment configuration to authorized staff. Use a single application instance for security-key ceremonies. Set `WEBAUTHN_ORIGIN` to the exact HTTPS origin employees open, and include that origin in `ALLOWED_ORIGINS`. Local development supports localhost on ports 3000 and 5000. Treat any subsequent change of domain as a security-key migration.

Set `DMS_RECOVERY_OFFICERS` to a comma-separated list of officer identities as returned by `whoami` on Windows. Protect the administrative host and command output. Run the following from the repository root under the designated officer's OS account with the installation's database configuration.

```powershell
node server/scripts/account-officer.js bootstrap "First MC" "approved-case-reference"
node server/scripts/account-officer.js request "Existing MC" "identity-check-reference"
node server/scripts/account-officer.js approve "Existing MC" "identity-check-reference"
```

Bootstrap works only when the database contains zero MC accounts. For an existing MC without an enrolled key, or one who lost all recovery methods, verify identity in person and use **request**, then **approve** from a different officer account within one hour. Once approved, hand the displayed code directly to the employee. Use **Activate account** for a pending account and **Forgot password? → use an agency IT recovery code** for an existing active account. The employee has 30 minutes to set a password and enroll a key. They should store their recovery code offline and add a backup key from **Manage security keys**. Notify the owner through an independently verified agency contact.

If the existing `admin` account is pending its first security-key enrollment and there is no enrolled MC who can sign in, the authorized system owner can use `node server/scripts/account-officer.js owner-activate admin "case-reference"`. Set `DMS_SYSTEM_OWNER` in the server's local configuration to that owner's OS identity and run the command under that identity. Issuance records the owner and case reference. Only the same owner can retry after a code expires, and successful activation closes this exception permanently. The normal officer recovery workflow applies thereafter.

The upgraded server rejects legacy session tokens. Production startup retires seeded passwords that still match their shipped value, including on disabled accounts. Existing individually chosen passwords remain usable. MC access requires enrollment. Only isolated tests and development installations explicitly configured with `DMS_SEED_DEMO_USERS=true` create demo users.

MC creates all subsequent accounts in **User Management**. Hand activation and reset codes to the verified employee in person. Reissuing a code invalidates the previous one. Users change their own passwords from the dashboard. For a forgotten password, MC issues a reset code for regular users. MC users can use their saved recovery code with a registered key. Review outstanding recovery notifications in **User Management**, notify owners through their verified agency contacts, and mark delivery complete. Security events are stored in `security_events` separately from document audit history.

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
