// Run on the administrative host with the installation's database configuration.
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { db, initDb, isSqlite } = require('../lib/db');
const { issue, reactivate, audit, lockedUser, active } = require('../lib/accountSecurity');
const os = require('node:os');
const ownerActions = ['owner-activate', 'owner-password-reset', 'owner-reactivate'];
async function main() {
  const [action, username, reference] = process.argv.slice(2);
  if (
    !username ||
    !reference ||
    !['bootstrap', ...ownerActions].includes(action)
  )
    throw Error(
      'Usage: node server/scripts/account-officer.js bootstrap|owner-activate|owner-password-reset|owner-reactivate username case-reference',
    );
  const operator =
    process.platform === 'win32'
      ? require('node:child_process')
          .execFileSync('whoami.exe', { encoding: 'utf8' })
          .trim()
          .toLowerCase()
      : os.userInfo().username;
  const allowed = (process.env.DMS_RECOVERY_OFFICERS || '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
  if (ownerActions.includes(action)) {
    if (operator.toLowerCase() !== process.env.DMS_SYSTEM_OWNER?.trim().toLowerCase())
      throw Error('This OS identity is not the configured DMS system owner.');
  } else if (!allowed.includes(operator.toLowerCase())) {
    throw Error('This OS identity is not a designated recovery officer.');
  }
  await initDb();
  const result = await performAction(action, username, reference, operator);
  console.log(result);
}
async function performAction(action, username, reference, operator) {
  return db.securityTransaction(async (q) => {
    if (action === 'owner-reactivate') {
      // Keep MC availability stable until the reactivation commits.
      if (!isSqlite) await q('LOCK TABLE users IN EXCLUSIVE MODE');
      const u = await lockedUser(q, 'username', username);
      if (!active(u) || u.role !== 'MC') throw Error('An enabled MC account is required.');
      const [otherMc] = await q(
        "SELECT id FROM users WHERE id<>? AND role='MC' AND isActive=TRUE AND pending=0 AND totp_secret IS NOT NULL AND password<>'!' LIMIT 1",
        [u.id],
      );
      if (otherMc) throw Error('Another enrolled MC can reactivate this account.');
      const [ticket] = await q(
        "SELECT user_id FROM account_codes WHERE user_id=? AND purpose='activate' AND expires>?",
        [u.id, new Date().toISOString()],
      );
      if (ticket) throw Error('A valid activation code has already been issued.');
      await audit(q, operator, u.username, 'owner reactivation approved: ' + reference);
      return reactivate(q, u, operator);
    }
    if (action === 'owner-password-reset') {
      if (username !== 'admin')
        throw Error('Owner password reset is limited to the existing admin account.');
      const admin = await lockedUser(q, 'username', username);
      if (
        !active(admin) ||
        admin.role !== 'MC' ||
        !admin.pending ||
        admin.password !== '!' ||
        !admin.totp_secret
      ) {
        throw Error(
          'This reset requires the retired admin password and an enrolled authenticator.',
        );
      }
      const [previousActivation] = await q(
        'SELECT user_id FROM owner_activation WHERE id=1 AND user_id=? AND operator=? AND completed=1',
        [admin.id, operator],
      );
      const [retired] = await q(
        "SELECT subject FROM security_events WHERE subject=? AND action='default password retired' LIMIT 1",
        [username],
      );
      if (!previousActivation || !retired)
        throw Error('The audited owner activation and password retirement are required.');
      const availableMc = await q(
        "SELECT * FROM users WHERE role='MC' AND pending=0 AND totp_secret IS NOT NULL",
      );
      if (availableMc.some(active))
        throw Error('The one-time lockout reset is only available when no MC can sign in.');
      const [record] = await q('SELECT * FROM owner_password_reset WHERE id=1');
      if (
        record &&
        (record.completed ||
          record.user_id !== admin.id ||
          record.operator !== operator ||
          record.session_version !== admin.session_version)
      ) {
        throw Error('The one-time owner password reset is unavailable.');
      }
      const [existingCode] = await q(
        'SELECT user_id FROM account_codes WHERE user_id=? AND expires>?',
        [admin.id, new Date().toISOString()],
      );
      if (existingCode) throw Error('A valid code already exists for admin.');
      if (!record) {
        await q(
          'INSERT INTO owner_password_reset(id,user_id,operator,session_version) VALUES(1,?,?,?)',
          [admin.id, operator, admin.session_version],
        );
      }
      await audit(q, operator, username, 'one-time owner password reset approved: ' + reference);
      return issue(q, admin, 'owner-password-reset', operator);
    }
    if (action === 'owner-activate') {
      if (username !== 'admin')
        throw Error('Owner activation is limited to the existing admin account.');
      const admin = await lockedUser(q, 'username', username);
      if (!active(admin) || admin.role !== 'MC' || !admin.pending || admin.totp_secret) {
        throw Error(
          'An enabled admin account awaiting initial authenticator enrollment is required.',
        );
      }
      const mcAccounts = await q("SELECT * FROM users WHERE role='MC' AND pending=0");
      if (mcAccounts.some((u) => active(u) && u.totp_secret)) {
        throw Error('An enrolled MC can already issue activation codes.');
      }
      const [record] = await q('SELECT * FROM owner_activation WHERE id=1');
      if (
        record &&
        (record.completed || record.user_id !== admin.id || record.operator !== operator)
      ) {
        throw Error('One-time owner activation is unavailable.');
      }
      const [ticket] = await q('SELECT user_id FROM account_codes WHERE user_id=? AND expires>?', [
        admin.id,
        new Date().toISOString(),
      ]);
      if (ticket) throw Error('A valid admin activation code has already been issued.');
      if (!record) {
        await q('INSERT INTO owner_activation(id,user_id,operator) VALUES(1,?,?)', [
          admin.id,
          operator,
        ]);
      }
      await audit(q, operator, username, 'owner activation authorized: ' + reference);
      return issue(q, admin, 'activate', operator);
    }
    if (action === 'bootstrap') {
      // Serialize first-account provisioning even when the table is empty.
      if (!isSqlite) await q('LOCK TABLE users IN EXCLUSIVE MODE');
      if ((await q("SELECT id FROM users WHERE role='MC'")).length)
        throw Error('An MC already exists.');
      const now = new Date().toISOString();
      const [u] = await q(
        "INSERT INTO users(username,password,role,isActive,pending,createdAt,updatedAt) VALUES(?,'!','MC',TRUE,1,?,?) RETURNING *",
        [username, now, now],
      );
      await audit(q, operator, u.username, 'first MC account created: ' + reference);
      return issue(q, u, 'activate', operator);
    }
    throw Error('Unknown account action.');
  });
}
module.exports = { performAction };
if (require.main === module)
  main()
    .catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    })
    .finally(() => db.closeDb());
