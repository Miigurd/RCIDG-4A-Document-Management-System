# Document Management System

The React interface and Express API run together on port 5000 in the standard Windows deployment.

## Run this local copy

Open `scripts/windows/start-dms-production.bat` and visit <http://192.168.100.166:5000>. The launcher expects the production build and both dependency trees to be installed. Run one instance on port 5000 at a time.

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
