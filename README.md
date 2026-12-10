# Document Management System

The React interface and Express API run together on port 5000 in the standard Windows deployment.

## Run this local copy

Run `npm run start:local` from the development checkout and open the printed `http://localhost:5000` URL. The server binds to `127.0.0.1` and compiles the frontend on startup. Saving frontend files rebuilds the page, and saving server code restarts the API. Set `DMS_DEV_PORT` if you need a different local port. Use separate development data and credentials from the deployed server.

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

Set `NODE_ENV=production` for an operational installation. Before upgrade, back up the database, identify the existing MC accounts and designate two agency IT recovery officers with separate OS accounts. Restrict host access, database credentials and deployment configuration to authorized staff. Set `DMS_ORIGIN` to the exact HTTPS origin employees open, and include that origin in `ALLOWED_ORIGINS`. Local development supports localhost on ports 3000 and 5000. Update `DMS_ORIGIN` if you change the public address.

Set `DMS_RECOVERY_OFFICERS` to a comma-separated list of officer identities as returned by `whoami` on Windows. Protect the administrative host and command output. Run the following from the repository root under the designated officer's OS account with the installation's database configuration.

```powershell
node server/scripts/account-officer.js bootstrap "First MC" "approved-case-reference"
node server/scripts/account-officer.js request "Existing MC" "identity-check-reference"
node server/scripts/account-officer.js approve "Existing MC" "identity-check-reference"
```

Bootstrap works only when the database contains zero MC accounts. For an existing MC without an enrolled authenticator, or one who lost all recovery methods, verify identity in person and use **request**, then **approve** from a different officer account within one hour. Once approved, hand the displayed code directly to the employee. Use **Activate account** for a pending account and **Forgot password? → use an agency IT recovery code** for an existing active account. The employee has 30 minutes to set a password and enroll an authenticator app. They should store their recovery code offline. Notify the owner through an independently verified agency contact.

If the existing `admin` account is pending its first authenticator enrollment and there is no enrolled MC who can sign in, the authorized system owner can use `node server/scripts/account-officer.js owner-activate admin "case-reference"`. Set `DMS_SYSTEM_OWNER` in the server's local configuration to that owner's OS identity and run the command under that identity. Issuance records the owner and case reference. Only the same owner can retry after a code expires, and successful activation closes this exception permanently. The normal officer recovery workflow applies thereafter.

The upgraded server rejects legacy session tokens. Production startup retires seeded passwords that still match their shipped value, including on disabled accounts. Existing individually chosen passwords remain usable. All accounts require authenticator-app enrollment. During the upgrade, accounts without an authenticator app return to **Pending activation** and need a fresh invitation if their original code has expired. Legacy security-key credentials and their recovery codes are removed. Restart with `DMS_ORIGIN` set to the existing HTTPS address. If the one-time owner exception was already completed and every MC needs enrollment, use the two-officer recovery process. Only isolated tests and development installations explicitly configured with `DMS_SEED_DEMO_USERS=true` create demo users.

MC creates all subsequent accounts in **User Management**. Hand activation and reset codes to the verified employee in person. Reissuing a code invalidates the previous one. Users change their own passwords from the dashboard. For a forgotten password, MC issues a reset code for regular users. Any user can reset a forgotten password with a saved recovery code and an authenticator code. To replace a lost authenticator, the user can supply their password and saved recovery code. If a regular user has lost both, MC verifies their identity and issues an assisted recovery code. For MC accounts the two-officer process applies. Review outstanding recovery notifications in **User Management**, notify owners through their verified agency contacts, and mark delivery complete. Security events are stored in `security_events` separately from document audit history.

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
