const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const webauthn = require('@simplewebauthn/server');
const { db, isSqlite } = require('./db');
const { configuredOrigin } = require('./transport');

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
const origin = configuredOrigin(process.env.WEBAUTHN_ORIGIN);
const rpID = origin?.hostname || 'localhost';
const expectedOrigins = origin
  ? origin.origin
  : ['http://localhost:3000', 'http://localhost:5000'];
const challenges = new Map();
function challengeId(data) {
  const id = secret();
  const now = Date.now();
  for (const [key, entry] of challenges) if (entry.until <= now) challenges.delete(key);
  if (challenges.size >= 2048) fail('Please retry in a few minutes.', 429);
  challenges.set(id, { ...data, until: now + 180000 });
  return id;
}
async function factor(user, purpose, body, enroll = false) {
  const keys = JSON.parse(user.keys_json);
  if (enroll && keys.length >= 8) fail('Remove an unused key before registering another.');
  if (!enroll && !keys.length) fail('Contact agency IT to enroll a security key.', 403);
  const binding = [user.id, user.session_version, purpose, enroll].join('/');
  if (!body.proof) {
    const descriptors = keys.map((key) => ({ id: key.id }));
    const options = enroll
      ? await webauthn.generateRegistrationOptions({
          rpName: 'DMS',
          rpID,
          userID: Buffer.from(String(user.id)),
          userName: user.username,
          excludeCredentials: descriptors,
          authenticatorSelection: { userVerification: 'required' },
        })
      : await webauthn.generateAuthenticationOptions({
          rpID,
          allowCredentials: descriptors,
          userVerification: 'required',
        });
    return { options, enroll, challengeId: challengeId({ binding, challenge: options.challenge }) };
  }
  const entry = challenges.get(body.challengeId);
  challenges.delete(body.challengeId);
  if (!entry || entry.binding !== binding || entry.until <= Date.now())
    fail('Security key request expired.');
  const config = {
    response: body.proof,
    expectedChallenge: entry.challenge,
    expectedOrigin: expectedOrigins,
    expectedRPID: rpID,
    requireUserVerification: true,
  };
  try {
    if (enroll) {
      const result = await webauthn.verifyRegistrationResponse(config);
      if (!result.verified) fail('Security key rejected.');
      const key = result.registrationInfo.credential;
      keys.push({
        id: key.id,
        publicKey: Buffer.from(key.publicKey).toString('base64url'),
        counter: key.counter,
      });
    } else {
      const key = keys.find((k) => k.id === body.proof.id);
      if (!key) fail('Unknown security key.');
      const result = await webauthn.verifyAuthenticationResponse({
        ...config,
        credential: { ...key, publicKey: Buffer.from(key.publicKey, 'base64url') },
      });
      if (!result.verified) fail('Security key rejected.');
      key.counter = result.authenticationInfo.newCounter;
    }
  } catch {
    fail('Security key verification failed.', 403);
  }
  return { keys };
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
      return issue(q, u, u.pending ? 'activate' : 'reset', actor.username);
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
      if (u.role === 'MC' || JSON.parse(u.keys_json).length) {
        const f = await factor(u, 'login', req.body);
        if (f.options) return f;
        await q('UPDATE users SET keys_json=? WHERE id=?', [JSON.stringify(f.keys), u.id]);
      }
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
      let keys = JSON.parse(u.keys_json);
      if (u.role === 'MC' || keys.length) {
        const f = await factor(u, 'change-password', req.body);
        if (f.options) return f;
        keys = f.keys;
      }
      await q(
        'UPDATE users SET password=?,keys_json=?,session_version=session_version+1 WHERE id=?',
        [await password(req.body.password), JSON.stringify(keys), u.id],
      );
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
  app.get(
    '/auth/keys',
    auth,
    route(async (q, req) => {
      const u = await current(q, req);
      return { keys: JSON.parse(u.keys_json).map((k) => k.id) };
    }),
  );
  app.post(
    '/auth/manage-key',
    auth,
    limiter,
    route(async (q, req) => {
      const u = await current(q, req);
      if (
        typeof req.body.currentPassword !== 'string' ||
        !(await bcrypt.compare(req.body.currentPassword, u.password))
      )
        fail('Current password is incorrect.', 403);
      const remove = req.body.remove;
      const purpose = remove ? 'remove-key/' + remove : 'add-key';
      let keys;
      if (!req.body.enrollment) {
        const verified = await factor(u, purpose, req.body);
        if (verified.options) return verified;
        keys = verified.keys;
        if (remove) {
          if (keys.length < 2 || !keys.some((k) => k.id === remove))
            fail('Keep at least one registered key.');
          keys = keys.filter((k) => k.id !== remove);
        } else {
          const start = await factor(
            { ...u, keys_json: JSON.stringify(keys) },
            'backup-enrollment',
            {},
            true,
          );
          await q('UPDATE users SET keys_json=? WHERE id=?', [JSON.stringify(keys), u.id]);
          return { ...start, enrollment: true };
        }
      } else {
        const result = await factor(u, 'backup-enrollment', req.body, true);
        if (!result.keys) fail('Enrollment confirmation required.');
        keys = result.keys;
      }
      await q('UPDATE users SET keys_json=?,session_version=session_version+1 WHERE id=?', [
        JSON.stringify(keys),
        u.id,
      ]);
      await audit(q, u.username, u.username, remove ? 'key removed' : 'backup key added');
      return { ok: true, disconnect: u.id };
    }),
  );
  for (const purpose of ['activate', 'reset', 'recover-mc']) {
    app.post(
      '/auth/' + purpose,
      limiter,
      route(async (q, req) => {
        const u = await lockedUser(q, 'username', String(req.body.username || '').trim());
        const code = typeof req.body.code === 'string' ? digest(req.body.code.trim()) : '';
        if (!active(u) || Boolean(u.pending) !== (purpose === 'activate'))
          fail('Invalid or expired code.');
        const [ticket] = await q(
          'SELECT * FROM account_codes WHERE user_id=? AND digest=? AND purpose=? AND expires>?',
          [u.id, code, purpose, new Date().toISOString()],
        );
        const backup = purpose === 'reset' && u.role === 'MC' && code === u.backup_hash;
        if (!ticket && !backup) fail('Invalid or expired code.');
        let keys = JSON.parse(u.keys_json);
        const enroll = purpose === 'recover-mc' || (u.role === 'MC' && purpose === 'activate');
        if (enroll || keys.length || u.role === 'MC') {
          const f = await factor(
            enroll ? { ...u, keys_json: '[]' } : u,
            purpose + code,
            req.body,
            enroll,
          );
          if (f.options) return f;
          keys = f.keys;
        }
        const backupCode = enroll || backup ? secret() : null;
        await q(
          'UPDATE users SET password=?, pending=0, keys_json=?, backup_hash=?,session_version=session_version+1 WHERE id=?',
          [
            await password(req.body.password),
            JSON.stringify(keys),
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
            await audit(q, ownerActivation.operator, u.username, 'one-time owner activation completed');
          }
        }
        if (purpose !== 'activate')
          await q('INSERT INTO recovery_notices(user_id,created,completed_by) VALUES(?,?,NULL)', [
            u.id,
            new Date().toISOString(),
          ]);
        return { ok: true, backupCode, disconnect: u.id };
      }),
    );
  }
}
module.exports = { install, issue, audit, active, enabled, lockedUser, summary };
