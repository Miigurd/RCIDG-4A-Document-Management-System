// Run from the server directory on a host restricted to authorized agency IT.
require('dotenv').config({ path: require('path').join(__dirname, '../.env') });
const { db, initDb } = require('../lib/db');
const { issue, audit, lockedUser, active } = require('../lib/accountSecurity');
const os = require('node:os');
async function main() {
  const [action, username, reference] = process.argv.slice(2);
  if (!username || !reference || !['bootstrap', 'request', 'approve', 'owner-activate'].includes(action))
    throw Error(
      'Usage: node server/scripts/account-officer.js bootstrap|request|approve|owner-activate username case-reference',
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
  if (action === 'owner-activate') {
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
    if (action === 'owner-activate') {
      if (username !== 'admin') throw Error('Owner activation is limited to the existing admin account.');
      const admin = await lockedUser(q, 'username', username);
      if (!active(admin) || admin.role !== 'MC' || !admin.pending || JSON.parse(admin.keys_json).length) {
        throw Error('An enabled admin account awaiting initial MC enrollment is required.');
      }
      const mcAccounts = await q("SELECT * FROM users WHERE role='MC' AND pending=0");
      if (mcAccounts.some((u) => active(u) && JSON.parse(u.keys_json).length)) {
        throw Error('An enrolled MC can already issue activation codes.');
      }
      const [record] = await q('SELECT * FROM owner_activation WHERE id=1');
      if (record && (record.completed || record.user_id !== admin.id || record.operator !== operator)) {
        throw Error('One-time owner activation is unavailable.');
      }
      const [ticket] = await q('SELECT user_id FROM account_codes WHERE user_id=? AND expires>?', [
        admin.id,
        new Date().toISOString(),
      ]);
      if (ticket) throw Error('A valid admin activation code has already been issued.');
      if (!record) {
        await q('INSERT INTO owner_activation(id,user_id,operator) VALUES(1,?,?)', [admin.id, operator]);
      }
      await audit(q, operator, username, 'owner activation authorized: ' + reference);
      return issue(q, admin, 'activate', operator);
    }
    if (action === 'bootstrap') {
      // Serialize first-account provisioning even when the table is empty.
      if (!require('../lib/db').isSqlite) await q('LOCK TABLE users IN EXCLUSIVE MODE');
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
    const u = await lockedUser(q, 'username', username);
    if (!active(u) || (u.role !== 'MC' && !JSON.parse(u.keys_json).length)) throw Error('An enabled account with an MFA requirement is required.');
    await q(
      'CREATE TABLE IF NOT EXISTS officer_requests(user_id INTEGER PRIMARY KEY, officer TEXT, reference TEXT, expires TEXT, version INTEGER)',
    );
    if (action === 'request') {
      await q('DELETE FROM officer_requests WHERE user_id=?', [u.id]);
      await q('INSERT INTO officer_requests VALUES(?,?,?,?,?)', [
        u.id,
        operator,
        reference,
        new Date(Date.now() + 3600000).toISOString(),
        u.session_version,
      ]);
      await audit(q, operator, username, 'recovery requested ' + reference);
      return { requested: true };
    }
    const [r] = await q(
      'SELECT * FROM officer_requests WHERE user_id=? AND reference=? AND expires>? AND version=?',
      [u.id, reference, new Date().toISOString(), u.session_version],
    );
    if (!r || r.officer === operator) throw Error('Independent, unexpired approval required.');
    await q('DELETE FROM officer_requests WHERE user_id=?', [u.id]);
    await q(
      "UPDATE users SET session_version=session_version+1,backup_hash=NULL,password='!' WHERE id=?",
      [u.id],
    );
    await audit(q, operator, username, 'recovery approved ' + reference);
    return issue(q, u, u.pending ? 'activate' : 'recover-mc', operator);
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
