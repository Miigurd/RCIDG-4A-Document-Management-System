const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const totp = require('./totp');
const { db, isSqlite } = require('./db');

const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const secret = () => crypto.randomBytes(24).toString('base64url');
const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const active = (user) => Boolean(user && (user.isActive ?? user.isactive));
const enabled = (user) => active(user) && !user.pending;
const summary = (u) => ({
  id: u.id,
  username: u.username,
  role: u.role,
  section: u.section,
  pending: u.pending,
  isActive: active(u),
});
const roles = ['MC', 'SECTION', 'VIEWER'];
const audit = (q, actor, subject, action) =>
  q('INSERT INTO security_events(actor,subject,action,occurred) VALUES(?,?,?,?)', [
    actor,
    subject,
    action,
    new Date().toISOString(),
  ]);
async function lockedUser(q, field, value) {
  return (
    await q('SELECT * FROM users WHERE ' + field + '=?' + (isSqlite ? '' : ' FOR UPDATE'), [value])
  )[0];
}
async function issue(q, user, purpose, actor) {
  const code = secret();
  const expires = new Date(Date.now() + 30 * 60000).toISOString();
  await q('DELETE FROM account_codes WHERE user_id=?', [user.id]);
  await q('INSERT INTO account_codes(user_id,purpose,digest,expires) VALUES(?,?,?,?)', [
    user.id,
    purpose,
    digest(code),
    expires,
  ]);
  await audit(q, actor, user.username, purpose + ' code issued');
  return { code, expires };
}
function password(value) {
  if (typeof value !== 'string' || [...value].length < 15 || Buffer.byteLength(value) > 72)
    fail('Use at least 15 characters and at most 72 UTF-8 bytes.');
  return bcrypt.hash(value, 12);
}
async function verifyAuthenticator(q, user, code) {
  const secret = totp.open(user.totp_secret, 'user:' + user.id);
  const step = secret && totp.match(Buffer.from(secret, 'base64'), code, user.totp_step);
  if (step == null) fail('Invalid or already used authenticator code.', 403);
  await q('UPDATE users SET totp_step=? WHERE id=?', [step, user.id]);
}

function install({ validAccountSection, app, auth, mc, limiter, sign, disconnect }) {
  const route = (fn) => async (req, res, next) => {
    try {
      req.body ||= {};
      const result = await db.securityTransaction((q) => fn(q, req));
      if (result.disconnect) disconnect(result.disconnect);
      delete result.disconnect;
      res
        .status(result.created ? 201 : 200)
        .set('Cache-Control', 'no-store')
        .json(result);
    } catch (e) {
      if (e.status) {
        const actor = req.user?.username || 'anonymous';
        const subject = String(req.body?.username || actor).slice(0, 200);
        await db.securityTransaction((q) => audit(q, actor, subject, req.route.path + ' rejected'));
        return res.status(e.status).json({ error: e.message });
      }
      if (e.code === '23505' || (e.code === 'SQLITE_CONSTRAINT' && /UNIQUE/.test(e.message)))
        return res.status(409).json({ error: 'Username already exists' });
      next(e);
    }
  };
  const current = async (q, req) => {
    const u = await lockedUser(q, 'id', req.user.id);
    if (!enabled(u) || u.session_version !== req.user.session_version || u.role !== req.user.role)
      fail('Sign in again.', 401);
    return u;
  };
  app.post(
    '/users',
    auth,
    mc,
    route(async (q, req) => {
      const actor = await current(q, req);
      const { username, role, section, password: supplied } = req.body;
      if (
        typeof username !== 'string' ||
        !username.trim() ||
        !roles.includes(role) ||
        (role === 'SECTION' && !validAccountSection(section)) ||
        supplied !== undefined
      )
        fail('Supply username, role and applicable section only.');
      const now = new Date().toISOString();
      const [u] = await q(
        'INSERT INTO users(username,password,role,section,pending,isActive,createdAt,updatedAt) VALUES(?,?,?,?,1,TRUE,?,?) RETURNING *',
        [username.trim(), '!', role, role === 'SECTION' ? section : null, now, now],
      );
      await audit(q, actor.username, u.username, 'account created: ' + role);
      return {
        created: true,
        user: summary(u),
        ...(await issue(q, u, 'activate', actor.username)),
      };
    }),
  );
  app.post(
    '/users/:id/code',
    auth,
    mc,
    route(async (q, req) => {
      const actor = await current(q, req);
      const u = await lockedUser(q, 'id', Number(req.params.id));
      if (!active(u)) fail('Account unavailable.');
      if (!u.pending && u.role === 'MC') fail('Use the agency IT recovery process.', 403);
      const purpose = u.pending
        ? 'activate'
        : req.body.replaceAuthenticator === true
          ? 'recover-account'
          : 'reset';
      return issue(q, u, purpose, actor.username);
    }),
  );
  app.post(
    '/auth/login',
    limiter,
    route(async (q, req) => {
      if (!req.body?.username || typeof req.body.password !== 'string' || !req.body.password)
        fail('Username and password are required.');
      const u = await lockedUser(q, 'username', String(req.body.username).trim());
      if (
        !enabled(u) ||
        typeof req.body.password !== 'string' ||
        !(await bcrypt.compare(req.body.password, u.password))
      )
        fail('Invalid credentials', 401);
      if (!u.totp_secret) fail('Invalid credentials', 401);
      await verifyAuthenticator(q, u, req.body.totpCode);
      return { token: sign(u), user: summary(u) };
    }),
  );
  app.post(
    '/auth/change-password',
    auth,
    limiter,
    route(async (q, req) => {
      const u = await current(q, req);
      if (
        typeof req.body.currentPassword !== 'string' ||
        !(await bcrypt.compare(req.body.currentPassword, u.password))
      )
        fail('Current password is incorrect.', 403);
      await verifyAuthenticator(q, u, req.body.totpCode);
      await q('UPDATE users SET password=?,session_version=session_version+1 WHERE id=?', [
        await password(req.body.password),
        u.id,
      ]);
      await q('DELETE FROM account_codes WHERE user_id=?', [u.id]);
      await audit(q, u.username, u.username, 'password changed');
      return { ok: true, disconnect: u.id };
    }),
  );
  app.get(
    '/users/recovery-notices',
    auth,
    mc,
    route(async (q, req) => {
      await current(q, req);
      return {
        notices: await q(
          'SELECT n.user_id,n.created,u.username FROM recovery_notices n JOIN users u ON n.user_id=u.id WHERE n.completed_by IS NULL ORDER BY n.created',
        ),
      };
    }),
  );
  app.post(
    '/users/:id/notice-completed',
    auth,
    mc,
    route(async (q, req) => {
      const actor = await current(q, req);
      const [notice] = await q(
        'UPDATE recovery_notices SET completed_by=? WHERE user_id=? AND created=? AND completed_by IS NULL RETURNING user_id',
        [actor.username, Number(req.params.id), req.body.created],
      );
      if (!notice) fail('Notification already completed or unavailable.');
      await audit(
        q,
        actor.username,
        String(notice.user_id),
        'owner notified through verified agency contact',
      );
      return { ok: true };
    }),
  );
  for (const purpose of ['activate', 'reset', 'recover-account', 'replace-authenticator']) {
    app.post(
      '/auth/' + purpose,
      limiter,
      route(async (q, req) => {
        const { username, code, totpCode, enrollment, currentPassword } = req.body;
        const u = await lockedUser(q, 'username', String(username || '').trim());
        const codeHash = typeof code === 'string' ? digest(code.trim()) : '';
        if (!active(u) || Boolean(u.pending) !== (purpose === 'activate'))
          fail('Invalid or expired code.');
        const [ticket] = await q(
          'SELECT * FROM account_codes WHERE user_id=? AND digest=? AND purpose=? AND expires>?',
          [u.id, codeHash, purpose, new Date().toISOString()],
        );
        const backup = Boolean(codeHash && codeHash === u.backup_hash);
        const replacing = purpose === 'replace-authenticator';
        if (replacing) {
          if (
            !backup ||
            typeof currentPassword !== 'string' ||
            !(await bcrypt.compare(currentPassword, u.password))
          ) {
            fail('Invalid password or recovery code.', 403);
          }
        } else if (!ticket && !(purpose === 'reset' && backup)) {
          fail('Invalid or expired code.');
        }

        const enrolling = purpose !== 'reset';
        let sealedSecret = u.totp_secret;
        let step;
        if (enrolling) {
          const context = [
            'enroll',
            u.id,
            u.session_version,
            purpose,
            codeHash,
            ticket?.expires || 'backup',
          ].join(':');
          if (!enrollment) return totp.enrollment(u.username, context);
          const setup = totp.open(enrollment, context);
          if (!setup || Date.now() >= setup.expires)
            fail('Authenticator setup expired. Start again.');
          step = totp.match(Buffer.from(setup.secret, 'base64'), totpCode);
          if (step === null) fail('Invalid authenticator code.', 403);
          sealedSecret = totp.seal(setup.secret, 'user:' + u.id);
        } else {
          await verifyAuthenticator(q, u, totpCode);
        }

        const backupCode = enrolling || backup ? secret() : null;
        await q(
          'UPDATE users SET password=?, pending=0, totp_secret=?, totp_step=COALESCE(?,totp_step), backup_hash=?,session_version=session_version+1 WHERE id=?',
          [
            replacing ? u.password : await password(req.body.password),
            sealedSecret,
            step ?? null,
            backupCode ? digest(backupCode) : u.backup_hash,
            u.id,
          ],
        );
        await q('DELETE FROM account_codes WHERE user_id=?', [u.id]);
        await audit(q, u.username, u.username, purpose + ' completed');
        if (purpose === 'activate') {
          const [ownerActivation] = await q(
            'UPDATE owner_activation SET completed=1 WHERE user_id=? AND completed=0 RETURNING operator',
            [u.id],
          );
          if (ownerActivation) {
            await audit(
              q,
              ownerActivation.operator,
              u.username,
              'one-time owner activation completed',
            );
          }
        } else {
          await q('INSERT INTO recovery_notices(user_id,created,completed_by) VALUES(?,?,NULL)', [
            u.id,
            new Date().toISOString(),
          ]);
        }
        return { ok: true, backupCode, disconnect: u.id };
      }),
    );
  }
}
module.exports = { install, issue, audit, active, enabled, lockedUser, summary };
