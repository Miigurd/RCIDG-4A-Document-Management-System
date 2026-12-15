const { execFileSync, spawnSync } = require('node:child_process');
const os = require('node:os');
const { db, initDb } = require('../lib/db');

const operator = process.platform === 'win32'
  ? execFileSync('whoami.exe', { encoding: 'utf8' }).trim().toLowerCase()
  : os.userInfo().username;

function runOfficer(...args) {
  return spawnSync(process.execPath, [require.resolve('../scripts/account-officer'), ...args], {
    encoding: 'utf8',
    env: { ...process.env, DMS_RECOVERY_OFFICERS: operator, DMS_SYSTEM_OWNER: operator },
  });
}

test('first MC setup needs only a username and audits creation without a reference', async () => {
  expect(runOfficer('bootstrap').stderr.trim()).toMatch(/bootstrap username$/);
  const result = runOfficer('bootstrap', 'First MC');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('code:');
  expect(runOfficer('bootstrap', 'Second MC').stderr).toContain('An MC already exists');

  await initDb();
  const events = await db.securityTransaction(q =>
    q("SELECT actor, subject, action FROM security_events WHERE action LIKE 'first MC%'"),
  );
  expect(events).toEqual([
    { actor: operator, subject: 'First MC', action: 'first MC account created' },
  ]);
});

test.each(['owner-activate', 'owner-reactivate'])('%s still requires a case reference', action => {
  expect(runOfficer(action, 'admin').stderr).toContain('username case-reference');
});
