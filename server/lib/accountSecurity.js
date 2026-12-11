const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { isShippedPassword } = require('./seedUsers');
const totp = require('./totp');
const { db, isSqlite } = require('./db');

const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const secret = () => crypto.randomBytes(24).toString('base64url');
const serverInstance = crypto.randomUUID();
const leaseMs = 120000;
function sessionActive(user) {
  return user?.active_session?.startsWith(serverInstance + '.') &&
    user.active_version === user.session_version && Number(user.active_until) > new Date().getTime();
}
function requireAvailable(user) {
  if (sessionActive(user)) fail('This account is already signed in. Sign out on the other device first.', 409);
}
const fail = (message, status = 400) => {
  throw Object.assign(new Error(message), { status });
};
const active = (user) => Boolean(user && (user.isActive ?? user.isactive));
const enabled = (user) => active(user) && !user.pending;
const canSignIn = (user) => enabled(user) && (user.role !== 'MC' || Boolean(user.totp_secret));
const summary = (u) => ({
  id: u.id,
  username: u.username,
  role: u.role,
  section: u.section,
  pending: u.pending,
  isActive: active(u),
  authenticatorEnabled: Boolean(u.totp_secret),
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
async function reactivate(q, user, actor) {
  await q(
    "UPDATE users SET password='!',pending=1,totp_secret=NULL,totp_step=-1,backup_hash=NULL,session_version=session_version+1 WHERE id=?",
    [user.id],
  );
  await q('DELETE FROM login_challenges WHERE user_id=?', [user.id]);
  await audit(q, actor, user.username, 'account reactivation started');
  return issue(q, user, 'activate', actor);
}
function validatePassword(value) {
  if (typeof value !== 'string' || [...value].length < 8 || Buffer.byteLength(value) > 72)
    fail('Use at least 8 characters and at most 72 UTF-8 bytes.');
  if (isShippedPassword(value)) fail('Choose a password different from the default password.');
}

function password(value) {
  validatePassword(value);
  return bcrypt.hash(value, 12);
}
async function verifyCurrentPassword(user, value) {
  if (typeof value !== 'string' || !(await bcrypt.compare(value, user.password)))
    fail('Current password is incorrect.', 403);
}

function confirmEnrollment(user, context, enrollment, code) {
  const setup = totp.open(enrollment, context);
  if (!setup || Date.now() >= setup.expires) fail('Authenticator setup expired. Start again.');
  const step = totp.match(Buffer.from(setup.secret, 'base64'), code);
  if (step === null) fail('Invalid authenticator code.', 403);
  return { sealedSecret: totp.seal(setup.secret, 'user:' + user.id), step };
}

async function verifyAuthenticator(q, user, code) {
  const secret = totp.open(user.totp_secret, 'user:' + user.id);
  const step = secret && totp.match(Buffer.from(secret, 'base64'), code, user.totp_step);
  if (step == null) fail('Invalid or already used authenticator code.', 403);
  await q('UPDATE users SET totp_step=? WHERE id=?', [step, user.id]);
}

async function verifyPassword(q, { username, password: suppliedPassword }) {
  if (
    typeof username !== 'string' ||
    !username.trim() ||
    typeof suppliedPassword !== 'string' ||
    !suppliedPassword
  ) {
    fail('Username and password are required.');
  }
  const user = await lockedUser(q, 'username', username.trim());
  if (
    !canSignIn(user) ||
    !(await bcrypt.compare(suppliedPassword, user.password))
  ) {
    fail('Invalid credentials', 401);
  }
  return user;
}

async function verifyLoginChallenge(q, { username, challenge }) {
  if (
    typeof username !== 'string' ||
    typeof challenge !== 'string' ||
    !/^[\w-]{32}$/.test(challenge)
  ) {
    fail('Sign-in request expired. Start again.', 401);
  }
  const user = await lockedUser(q, 'username', username.trim());
  if (!enabled(user) || !user.totp_secret) fail('Sign-in request expired. Start again.', 401);
  const [ticket] = await q(
    'SELECT user_id FROM login_challenges WHERE user_id=? AND digest=? AND session_version=? AND expires>?',
    [user.id, digest(serverInstance + challenge), user.session_version, new Date().toISOString()],
  );
  if (!ticket) fail('Sign-in request expired. Start again.', 401);
  return user;
}

function install({ validAccountSection, app, auth, mc, limiter, sign, verifyToken, disconnect }) {
  function beginSession(q, user) {
    requireAvailable(user);
    return issueSession(q, user);
  }
  async function issueSession(q, user) {
    const sid = serverInstance + '.' + secret();
    await q('UPDATE users SET active_session=?,active_until=?,active_version=session_version WHERE id=?',
      [sid, new Date().getTime() + leaseMs, user.id]);
    return { token: sign({ ...user, sid }), user: summary(user) };
  }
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
    if (!canSignIn(u) || !sessionActive(u) || u.active_session !== req.user.sid ||
        u.session_version !== req.user.session_version || u.role !== req.user.role)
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
      const id = Number(req.params.id);
      if (!Number.isSafeInteger(id) || id < 1) fail('Account unavailable.');
      if (!isSqlite) {
        await q('SELECT id FROM users WHERE id IN (?,?) ORDER BY id FOR UPDATE', [req.user.id, id]);
      }
      const actor = await current(q, req);
      const u = await lockedUser(q, 'id', id);
      if (!active(u)) fail('Account unavailable.');
      const { action } = req.body;
      if (u.pending && action === undefined && req.body.replaceAuthenticator === undefined) {
        return issue(q, u, 'activate', actor.username);
      }
      if (u.pending) fail('This account is pending activation.', 409);
      if (action === 'reissue-recovery-code') {
        const code = secret();
        await q('UPDATE users SET backup_hash=? WHERE id=?', [digest(code), u.id]);
        await audit(q, actor.username, u.username, 'recovery code reissued');
        return { code };
      }
      if (action === 'reactivate') {
        if (u.id === actor.id) fail('Ask another MC to reactivate your account.', 403);
        return { ...(await reactivate(q, u, actor.username)), disconnect: u.id };
      }
      fail('Choose a recovery action.');
    }),
  );
  app.post(
    '/auth/login/start',
    limiter,
    route(async (q, req) => {
      const user = await verifyPassword(q, req.body);
      requireAvailable(user);
      if (user.role === 'VIEWER' || !user.totp_secret) return beginSession(q, user);
      const challenge = secret();
      const expires = new Date(Date.now() + 5 * 60000).toISOString();
      await q(
        'INSERT INTO login_challenges(user_id,digest,expires,session_version) VALUES(?,?,?,?) ' +
          'ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,expires=excluded.expires,session_version=excluded.session_version',
        [user.id, digest(serverInstance + challenge), expires, user.session_version],
      );
      return { challenge };
    }),
  );
  app.post(
    '/auth/login',
    limiter,
    route(async (q, req) => {
      const u =
        req.body.challenge !== undefined
          ? await verifyLoginChallenge(q, req.body)
          : await verifyPassword(q, req.body);
      if (u.role !== 'VIEWER' && u.totp_secret) await verifyAuthenticator(q, u, req.body.totpCode);
      await q('DELETE FROM login_challenges WHERE user_id=?', [u.id]);
      return beginSession(q, u);
    }),
  );
  app.post('/auth/logout', auth, route(async (q, req) => {
    await q('UPDATE users SET active_session=NULL,active_until=NULL WHERE id=? AND active_session=?',
      [req.user.id, req.user.sid]);
    return { ok: true };
  }));
  // Release the login slot immediately. Only a reload can exchange the retired
  // session, and only until another sign-in overwrites it.
  app.post('/auth/pagehide', auth, route(async (q, req) => {
    await q('UPDATE users SET active_session=?, active_until=? WHERE id=? AND active_session=? AND active_until>?',
      ['closed.' + req.user.sid, Date.now() + 15000, req.user.id, req.user.sid, Date.now()]);
    return { ok: true };
  }));
  app.post('/auth/resume', route(async (q, req) => {
    let claims;
    try {
      claims = verifyToken(req.get('Authorization')?.replace(/^Bearer /, ''));
    } catch {
      fail('Sign in again.', 401);
    }
    const user = await lockedUser(q, 'id', claims.id);
    // The reload may arrive before pagehide. Rotating the ID makes a late
    // pagehide harmless and prevents a second exchange of the same token.
    if (!canSignIn(user) || !claims.sid ||
        (user.active_session !== claims.sid && user.active_session !== 'closed.' + claims.sid) ||
        !sessionActive({ ...user, active_session: claims.sid }) ||
        user.session_version !== claims.session_version || user.role !== claims.role ||
        user.username !== claims.username || user.section !== claims.section)
      fail('Sign in again.', 401);
    return issueSession(q, user);
  }));
  app.post('/auth/heartbeat', auth, route(async (q, req) => {
    const now = new Date().getTime();
    const rows = await q('UPDATE users SET active_until=? WHERE id=? AND active_session=? AND active_version=session_version AND active_until>? RETURNING id',
      [now + leaseMs, req.user.id, req.user.sid, now]);
    if (!rows.length) fail('Session expired.', 401);
    return { ok: true };
  }));
  app.post(
    '/auth/change-password',
    auth,
    limiter,
    route(async (q, req) => {
      const u = await current(q, req);
      await verifyCurrentPassword(u, req.body.currentPassword);
      if (u.totp_secret) await verifyAuthenticator(q, u, req.body.totpCode);
      await q('UPDATE users SET password=?,session_version=session_version+1 WHERE id=?', [
        await password(req.body.password),
        u.id,
      ]);
      await q('DELETE FROM account_codes WHERE user_id=?', [u.id]);
      await audit(q, u.username, u.username, 'password changed');
      return { ok: true, disconnect: u.id };
    }),
  );
  app.post(
    '/auth/authenticator',
    auth,
    limiter,
    route(async (q, req) => {
      const u = await current(q, req);
      if (u.role === 'MC') fail('An authenticator is required for MC accounts.', 403);
      const { action, currentPassword, enrollment, totpCode } = req.body;
      if (action !== 'enable' && action !== 'disable') fail('Choose an authenticator action.');
      const enabling = action === 'enable';
      if (enabling === Boolean(u.totp_secret)) fail('Authenticator settings have already changed.', 409);
      await verifyCurrentPassword(u, currentPassword);

      let sealedSecret = null;
      let step = -1;
      if (enabling) {
        const context = ['enable-authenticator', u.id, u.session_version].join(':');
        if (!enrollment) return totp.enrollment(u.username, context);
        ({ sealedSecret, step } = confirmEnrollment(u, context, enrollment, totpCode));
      } else {
        await verifyAuthenticator(q, u, totpCode);
      }

      await q(
        'UPDATE users SET totp_secret=?,totp_step=?,session_version=session_version+1 WHERE id=?',
        [sealedSecret, step, u.id],
      );
      await q('DELETE FROM login_challenges WHERE user_id=?', [u.id]);
      await audit(q, u.username, u.username, enabling ? 'authenticator enabled' : 'authenticator disabled');
      return { ok: true, disconnect: u.id };
    }),
  );
  for (const purpose of ['activate', 'reset', 'replace-authenticator']) {
    app.post(
      '/auth/' + purpose,
      limiter,
      route(async (q, req) => {
        const { username, code, totpCode, enrollment, currentPassword } = req.body;
        const u = await lockedUser(q, 'username', String(username || '').trim());
        const codeHash = typeof code === 'string' ? digest(code.trim()) : '';
        if (!active(u)) fail('Invalid or expired code.');
        const backup = Boolean(codeHash && codeHash === u.backup_hash);
        const replacing = purpose === 'replace-authenticator';
        const activating = purpose === 'activate';
        const skipAuthenticator = req.body.skipAuthenticator === true;
        const [ticket] = replacing
          ? []
          : await q(
              'SELECT * FROM account_codes WHERE user_id=? AND digest=? AND purpose=? AND expires>?',
              [u.id, codeHash, activating ? 'activate' : 'owner-password-reset', new Date().toISOString()],
            );
        const oneTimeReset = ticket?.purpose === 'owner-password-reset';
        const retiredPasswordRecovery =
          purpose === 'reset' &&
          u.password === '!' &&
          Boolean(u.totp_secret) &&
          (backup || oneTimeReset);
        if (Boolean(u.pending) !== activating && !retiredPasswordRecovery)
          fail('Invalid or expired code.');
        let ownerReset;
        if (oneTimeReset) {
          [ownerReset] = await q(
            'SELECT operator FROM owner_password_reset WHERE id=1 AND user_id=? AND session_version=? AND completed=0',
            [u.id, u.session_version],
          );
          if (
            !ownerReset ||
            !retiredPasswordRecovery ||
            !u.pending ||
            u.username !== 'admin' ||
            u.role !== 'MC'
          ) {
            fail('Invalid or expired code.');
          }
        }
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

        const canSkipAuthenticator = activating && u.role !== 'MC';
        if (skipAuthenticator && !canSkipAuthenticator)
          fail('Authenticator setup is required.', 403);
        if (!replacing) validatePassword(req.body.password);
        let sealedSecret = u.totp_secret;
        let step;
        if ((activating && u.role === 'VIEWER') || skipAuthenticator) {
          sealedSecret = null;
          step = -1;
        } else if (purpose !== 'reset') {
          const context = [
            'enroll',
            u.id,
            u.session_version,
            purpose,
            codeHash,
            ticket?.expires || 'backup',
          ].join(':');
          if (!enrollment) {
            return {
              ...(await totp.enrollment(u.username, context)),
              canSkipAuthenticator,
            };
          }
          ({ sealedSecret, step } = confirmEnrollment(u, context, enrollment, totpCode));
        } else {
          if (!u.totp_secret) fail('Contact MC to reactivate your account.', 403);
          await verifyAuthenticator(q, u, totpCode);
        }

        const backupCode = secret();
        await q(
          'UPDATE users SET password=?, pending=0, totp_secret=?, totp_step=COALESCE(?,totp_step), backup_hash=?,session_version=session_version+1 WHERE id=?',
          [
            replacing ? u.password : await password(req.body.password),
            sealedSecret,
            step ?? null,
            digest(backupCode),
            u.id,
          ],
        );
        await q('DELETE FROM account_codes WHERE user_id=?', [u.id]);
        await q('DELETE FROM login_challenges WHERE user_id=?', [u.id]);
        if (ownerReset) {
          await q('UPDATE owner_password_reset SET completed=1 WHERE id=1');
          await audit(
            q,
            ownerReset.operator,
            u.username,
            'one-time owner password reset completed',
          );
        }
        await audit(q, u.username, u.username, purpose + ' completed');
        if (activating) {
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
        }
        return { ok: true, backupCode, authenticatorEnabled: Boolean(sealedSecret), disconnect: u.id };
      }),
    );
  }
}
module.exports = { install, issue, reactivate, audit, active, enabled, canSignIn, sessionActive, lockedUser, summary };
