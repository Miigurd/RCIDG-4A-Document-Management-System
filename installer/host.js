const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { execFileSync, fork, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline/promises');
const { offices } = require('./server/lib/hostConfig');
const { zeroTierAddress } = require('./server/lib/transport');

function readProfile(file) {
  if (!fs.existsSync(file)) return null;
  try {
    const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (profile && typeof profile === 'object' && !Array.isArray(profile)) return profile;
  } catch {
    // Avoid exposing the contents of a malformed profile.
  }
  throw new Error('host.json is invalid. Restore a verified copy before proceeding.');
}

function validate(profile) {
  if (!Object.hasOwn(offices, profile.officeId)) throw new Error('Invalid officeId in host.json.');
  if (!['fresh', 'restore', 'upgrade'].includes(profile.dataMode)) throw new Error('Invalid dataMode in host.json.');
  if (!/^[a-f0-9]{64}$/i.test(profile.jwtSecret)) throw new Error('Invalid jwtSecret in host.json.');
  const key = Buffer.from(typeof profile.totpKey === 'string' ? profile.totpKey : '', 'base64');
  if (key.length !== 32 || key.toString('base64') !== profile.totpKey) throw new Error('Invalid totpKey in host.json.');
  if (typeof profile.owner !== 'string' || !profile.owner.trim()) throw new Error('Missing owner in host.json.');
  if (!Array.isArray(profile.recoveryOfficers) || !profile.recoveryOfficers.length ||
      profile.recoveryOfficers.some(value => typeof value !== 'string' || !value.trim() || value.includes(','))) {
    throw new Error('Invalid recoveryOfficers in host.json.');
  }
  zeroTierAddress(profile.zeroTierIp);
}

function saveProfile(file, profile) {
  validate(profile);
  const identity = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8' });
  const sid = identity.match(/S-1-[\d-]+/i)?.[0];
  if (!sid) throw new Error('Could not determine the Windows account SID.');
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    fs.closeSync(fs.openSync(temporary, 'wx'));
    try {
      execFileSync('icacls.exe', [
        temporary, '/inheritance:r', '/grant:r', '*' + sid + ':(F)', '*S-1-5-32-544:(F)',
      ], { stdio: 'pipe' });
    } catch {
      throw new Error('Could not restrict access to the host profile. Verify the Windows account and data folder.');
    }
    fs.writeFileSync(temporary, JSON.stringify(profile, null, 2) + '\n');
    fs.renameSync(temporary, file);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

async function withPrompt(action) {
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await action(async text => (await prompt.question(text)).trim());
  } finally {
    prompt.close();
  }
}

async function configure(file, existing, hasData) {
  await withPrompt(async ask => {
    let profile = existing;
    if (!existing?.officeId) {
      for (const [id, name] of Object.entries(offices)) console.log(id + ' = ' + name);
      const officeId = (await ask('Enter office ID from the left column: ')).toLowerCase();
      if (!Object.hasOwn(offices, officeId)) throw new Error('Select one of the listed offices.');
      const dataMode = (await ask(hasData || existing
        ? 'Existing installation detected. Type restore to adopt the office data: '
        : 'Type fresh for a new office or restore to move an existing office: ')).toLowerCase();
      if (!['fresh', 'restore'].includes(dataMode) || ((hasData || existing) && dataMode !== 'restore')) {
        throw new Error('Choose the indicated data mode before continuing.');
      }
      const owner = existing?.owner || execFileSync('whoami.exe', { encoding: 'utf8' }).trim();
      console.log('Windows host owner: ' + owner);
      const officers = await ask('Authorized bootstrap officers, comma separated (Enter for owner): ');
      const recoveryOfficers = officers ? officers.split(',').map(value => value.trim()) : [owner];
      if ((await ask('Confirm these identities with yes: ')).toLowerCase() !== 'yes') return;
      profile = {
        ...existing,
        officeId, dataMode, owner, recoveryOfficers,
        jwtSecret: existing?.jwtSecret ?? randomBytes(32).toString('hex'),
        totpKey: existing?.totpKey ?? randomBytes(32).toString('base64'),
      };
    }
    const address = await ask('Enter this host’s ZeroTier IPv4 address: ');
    profile = { ...profile, zeroTierIp: address };
    delete profile.address;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    saveProfile(file, profile);
    console.log(offices[profile.officeId] + ' data folder: ' + path.dirname(file));
    console.log(profile.dataMode === 'restore'
      ? 'Restore SQLite, uploads and the original authenticator key if needed before starting DMS.'
      : 'Use Start DMS Host to serve the office.');
  });
}

async function main() {
  const command = process.argv[2] || 'start';
  if (!['configure', 'start', 'bootstrap', 'recover'].includes(command)) throw new Error('Unknown host action.');
  if (!process.env.LOCALAPPDATA || !path.isAbsolute(process.env.LOCALAPPDATA)) {
    throw new Error('An absolute LOCALAPPDATA path is required.');
  }
  const data = path.join(process.env.LOCALAPPDATA, 'RCIDG-4A-DMS-Host');
  const file = path.join(data, 'host.json');
  const sqlite = path.join(data, 'dms.sqlite');
  const uploads = path.join(data, 'uploads');
  const profile = readProfile(file);

  if (command === 'configure') {
    await configure(file, profile, [sqlite, sqlite + '-wal', sqlite + '-shm', uploads].some(entry => fs.existsSync(entry)));
    return;
  }
  if (!profile?.officeId) throw new Error('Run Configure ZeroTier Address to set up or adopt this installation.');
  validate(profile);
  if (command !== 'start' && profile.dataMode !== 'upgrade') {
    throw new Error('Complete the first successful DMS start before running account commands.');
  }

  const hasDatabase = fs.existsSync(sqlite);
  if (profile.dataMode === 'fresh' && !hasDatabase &&
      [sqlite + '-wal', sqlite + '-shm', uploads].some(entry => fs.existsSync(entry))) {
    throw new Error('Existing storage was found without dms.sqlite. Restore the matched database before continuing.');
  }
  if (profile.dataMode === 'restore' && !fs.statSync(uploads, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error('Restore the matching uploads folder before starting DMS.');
  }
  // A retry after interrupted creation must validate the existing database.
  const dataMode = profile.dataMode === 'fresh' && hasDatabase ? 'upgrade' : profile.dataMode;
  const server = path.join(__dirname, 'server');
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: '5000',
    DMS_NETWORK_MODE: 'zerotier-http',
    DMS_BIND_HOST: profile.zeroTierIp,
    DMS_OFFICE_ID: profile.officeId,
    DMS_DATA_MODE: dataMode,
    DMS_TLS_CERT: '',
    DMS_TLS_KEY: '',
    JWT_SECRET: profile.jwtSecret,
    DMS_TOTP_KEY: profile.totpKey,
    DMS_SYSTEM_OWNER: profile.owner,
    DMS_RECOVERY_OFFICERS: profile.recoveryOfficers.join(','),
    DB_MODE: 'sqlite',
    SQLITE_PATH: sqlite,
    UPLOAD_DIR: uploads,
    DMS_BUILD_DIR: path.join(__dirname, 'build'),
  };
  if (command === 'start') {
    const child = fork(path.join(server, 'index.js'), ['--installed-host'], {
      env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    });
    // Both processes share the Windows console. Let the backend handle Ctrl+C.
    const keepLauncherOpen = () => {};
    process.on('SIGINT', keepLauncherOpen);
    child.once('message', message => {
      if (message !== 'dms-host-ready' || profile.dataMode === 'upgrade') return;
      try {
        saveProfile(file, { ...readProfile(file), dataMode: 'upgrade' });
      } catch (error) {
        console.error('Could not save upgrade mode: ' + error.message);
        child.send('dms-host-stop', sendError => {
          if (sendError) console.error('Stop DMS with Ctrl+C before retrying.');
        });
      }
    });
    child.once('error', error => console.error(error.message));
    child.once('close', status => {
      process.removeListener('SIGINT', keepLauncherOpen);
      process.exitCode = status ?? 1;
      if (process.exitCode) console.error('Review the error above, then retry Start DMS Host.');
    });
    return;
  }

  const args = await withPrompt(async ask => [
    path.join(server, 'scripts', 'account-officer.js'),
    command === 'recover' ? 'owner-reactivate' : 'bootstrap',
    await ask('MC username: '),
    ...(command === 'recover' ? [await ask('Approved case reference: ')] : []),
  ]);
  const result = spawnSync(process.execPath, args, { env, stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
  if (!process.exitCode) console.log('Keep the activation code private. Open Activate Account in the browser.');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
