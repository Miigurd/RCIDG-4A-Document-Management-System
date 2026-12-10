const request = require('supertest');
const { db } = require('../lib/db');
const loginMc = require('./loginMc');
const totp = require('../lib/totp');

describe('account management', () => {
  let app, server, mc;
  let testTime;
  const enrolled = new Map();
  function testCode(key, offset = 0) {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    let bits = 0;
    let buffer = 0;
    const bytes = [];
    for (const char of key) {
      buffer = (buffer << 5) | alphabet.indexOf(char);
      bits += 5;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >>> bits) & 255);
      }
    }
    return totp.codeAt(Buffer.from(bytes), totp.counter() + offset);
  }
  function nextCode(username) {
    testTime += 30000;
    return testCode(enrolled.get(username));
  }
  const password = 'A long private test password';
  const post = (url, body, token) => {
    const req = request(app).post(url);
    if (token) req.set('Authorization', 'Bearer ' + token);
    return req.send(body);
  };
  beforeAll(async () => {
    testTime = Date.now();
    jest.spyOn(Date, 'now').mockImplementation(() => testTime);
    process.env.LOGIN_RATE_LIMIT = '150';
    const service = require('../index');
    app = service.app;
    server = await service.startServer();
    mc = (await loginMc(app)).body.token;
    expect(mc).toBeTruthy();
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (server) await new Promise((r) => server.close(r));
  });
  test.each(['MC', 'SECTION', 'VIEWER'])(
    'MC creates a pending %s account and can reissue its invitation',
    async (role) => {
      const username = 'new-' + role;
      const invite = await post('/users', { username, role, section: 'INVES' }, mc);
      expect(invite.status).toBe(201);
      expect(invite.body.user).toMatchObject({ role, username, pending: 1 });
      expect(invite.body.user.password).toBeUndefined();
      expect((await post('/users', { username, role, section: 'INVES' }, mc)).status).toBe(409);
      const fields = { username, password, code: invite.body.code };
      expect((await post('/auth/login', fields)).status).toBe(401);
      const replacement = await post('/users/' + invite.body.user.id + '/code', {}, mc);
      expect((await post('/auth/activate', fields)).status).toBe(400);
      fields.code = replacement.body.code;
      const setup = (await post('/auth/activate', fields)).body;
      expect(setup.qrCode).toEqual(expect.stringContaining('data:image/png;base64,'));
      expect(setup.token).toBeUndefined();
      expect((await db.getUserById(invite.body.user.id)).pending).toBe(1);
      const completion = {
        ...fields,
        enrollment: setup.enrollment,
        totpCode: testCode(setup.setupKey),
      };
      const results = await Promise.all([
        post('/auth/activate', completion),
        post('/auth/activate', completion),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
      expect(results.find((r) => r.status === 200).body.backupCode).toBeTruthy();
      enrolled.set(username, setup.setupKey);
      expect((await post('/auth/login', { ...fields, totpCode: completion.totpCode })).status).toBe(
        403,
      );
      const stored = await db.getUserById(invite.body.user.id);
      expect(await require('bcryptjs').compare(password, stored.password)).toBe(true);
      const login = { ...fields, totpCode: nextCode(username) };
      const token = (await post('/auth/login', login)).body.token;
      expect((await post('/auth/login', login)).status).toBe(403);
      expect(token).toBeTruthy();
      if (role === 'MC') return;
      expect((await post('/users', { username: 'other', role: 'MC' }, token)).status).toBe(403);
      const reset = await post('/users/' + stored.id + '/code', {}, mc);
      expect(
        (await post('/auth/change-password', { currentPassword: 'incorrect', password }, token))
          .status,
      ).toBe(403);
      expect(
        (
          await post(
            '/auth/change-password',
            { currentPassword: password, password: password + '2', totpCode: nextCode(username) },
            token,
          )
        ).status,
      ).toBe(200);
      expect((await post('/auth/refresh', {}, token)).status).toBe(401);
      expect((await post('/auth/reset', { ...fields, code: reset.body.code })).status).toBe(400);
      const next = await post('/users/' + stored.id + '/code', {}, mc);
      expect(
        (
          await post('/auth/reset', {
            ...fields,
            code: next.body.code,
            totpCode: nextCode(username),
          })
        ).status,
      ).toBe(200);
      expect((await post('/auth/reset', { ...fields, code: next.body.code })).status).toBe(400);
    },
  );
  test('rejects administrative password assignment and unapproved MC recovery', async () => {
    const u = await db.getUserByUsername('admin');
    expect((await post('/users', { username: 'x', role: 'MC', password }, mc)).status).toBe(400);
    expect(
      (
        await request(app)
          .put('/users/' + u.id)
          .set('Authorization', 'Bearer ' + mc)
          .send({ password })
      ).status,
    ).toBe(400);
    expect((await post('/users/' + u.id + '/code', {}, mc)).status).toBe(403);
    expect((await post('/users', { role: 'MC', username: 'x' })).status).toBe(401);
  });
  test('expired invitations and recovery codes cannot be redeemed', async () => {
    const inv = await post('/users', { username: 'expired', role: 'VIEWER' }, mc);
    await db.securityTransaction((q) =>
      q('UPDATE account_codes SET expires=? WHERE user_id=?', [
        new Date(0).toISOString(),
        inv.body.user.id,
      ]),
    );
    expect(
      (await post('/auth/activate', { username: 'expired', code: inv.body.code, password })).status,
    ).toBe(400);
  });
  test('a user can replace an authenticator using their password and one saved recovery code', async () => {
    const username = 'lost-phone';
    const { body: invite } = await post('/users', { username, role: 'VIEWER' }, mc);
    const fields = { username, code: invite.code, password };
    const { body: setup } = await post('/auth/activate', fields);
    const confirmed = await post('/auth/activate', {
      ...fields,
      enrollment: setup.enrollment,
      totpCode: testCode(setup.setupKey),
    });
    expect(confirmed.status).toBe(200);
    enrolled.set(username, setup.setupKey);
    const login = await post('/auth/login', { username, password, totpCode: nextCode(username) });
    const replace = { username, currentPassword: password, code: confirmed.body.backupCode };
    expect(
      (await post('/auth/replace-authenticator', { ...replace, currentPassword: 'wrong' })).status,
    ).toBe(403);
    const { body: newSetup } = await post('/auth/replace-authenticator', replace);
    const done = await post('/auth/replace-authenticator', {
      ...replace,
      enrollment: newSetup.enrollment,
      totpCode: testCode(newSetup.setupKey),
    });
    expect(done.status).toBe(200);
    expect(done.body.backupCode).not.toBe(confirmed.body.backupCode);
    expect((await post('/auth/replace-authenticator', replace)).status).toBe(403);
    expect((await post('/auth/refresh', {}, login.body.token)).status).toBe(401);
    enrolled.set(username, newSetup.setupKey);
    expect(
      (await post('/auth/login', { username, password, totpCode: nextCode(username) })).status,
    ).toBe(200);
  });
  test('lost-authenticator recovery requires distinct operators and prevents reuse', async () => {
    const { performAction } = require('../scripts/account-officer');
    const u = await db.getUserByUsername('NUP Tala');
    await performAction('request', u.username, 'case-01', 'officer A');
    await expect(performAction('approve', u.username, 'case-01', 'officer A')).rejects.toThrow(
      'Independent',
    );
    await expect(performAction('approve', u.username, 'wrong-case', 'officer B')).rejects.toThrow(
      'Independent',
    );
    const ticket = await performAction('approve', u.username, 'case-01', 'officer B');
    expect(ticket.code).toBeTruthy();
    expect((await db.getUserById(u.id)).session_version).toBeGreaterThan(u.session_version);
    await expect(performAction('approve', u.username, 'case-01', 'officer B')).rejects.toThrow(
      'Independent',
    );
    const start = await post('/auth/recover-account', {
      username: u.username,
      code: ticket.code,
      password,
    });
    expect(start.body.enrollment).toBeTruthy();
    expect(start.body.token).toBeUndefined();
  });
  test('promotion revokes old sessions and keeps the required authenticator', async () => {
    const login = await post('/auth/login', {
      username: 'new-VIEWER',
      password,
      totpCode: nextCode('new-VIEWER'),
    });
    const u = await db.getUserByUsername('new-VIEWER');
    const update = await request(app)
      .put('/users/' + u.id)
      .set('Authorization', 'Bearer ' + mc)
      .send({ role: 'MC' });
    expect(update.body.user.pending).toBe(0);
    expect((await post('/auth/refresh', {}, login.body.token)).status).toBe(401);
    expect((await post('/auth/login', { username: u.username, password })).status).toBe(403);
    expect(
      (
        await post('/auth/login', {
          username: u.username,
          password,
          totpCode: nextCode(u.username),
        })
      ).body.user.role,
    ).toBe('MC');
  });
  test('disabled accounts cannot redeem codes and deleted accounts disappear from management', async () => {
    const inv = await post('/users', { username: 'disable-me', role: 'VIEWER' }, mc);
    const url = '/users/' + inv.body.user.id;
    expect(
      (
        await request(app)
          .put(url)
          .set('Authorization', 'Bearer ' + mc)
          .send({ isActive: false })
      ).status,
    ).toBe(200);
    expect(
      (await post('/auth/activate', { username: 'disable-me', code: inv.body.code, password }))
        .status,
    ).toBe(400);
    expect((await post(url + '/code', {}, mc)).status).toBe(400);
    expect(
      (
        await request(app)
          .delete(url)
          .set('Authorization', 'Bearer ' + mc)
      ).status,
    ).toBe(200);
    const list = await request(app)
      .get('/users')
      .set('Authorization', 'Bearer ' + mc);
    expect(list.body.users.some((u) => u.username === 'disable-me')).toBe(false);
    list.body.users.forEach((u) => expect(u.password).toBeUndefined());
  });
  test('owner activation is scoped to a locked-out admin and leaves an audit record', async () => {
    const { performAction } = require('../scripts/account-officer');
    const activate = (name = 'admin', operator = 'system owner') =>
      performAction('owner-activate', name, 'owner-01', operator);
    await expect(activate('NUP Tala')).rejects.toThrow('limited to the existing admin');
    await expect(activate()).rejects.toThrow('awaiting initial authenticator enrollment');

    await db.securityTransaction(async (q) => {
      await q("UPDATE users SET isActive=FALSE WHERE role='MC' AND username<>'admin'");
      await q("UPDATE users SET pending=1, totp_secret=NULL WHERE username='admin'");
    });
    const outcomes = await Promise.allSettled([activate(), activate()]);
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find((result) => result.status === 'rejected').reason.message).toMatch(
      /already been issued/,
    );
    const { code } = outcomes.find((result) => result.status === 'fulfilled').value;
    const start = await post('/auth/activate', { username: 'admin', code, password });
    expect(start.body.enrollment).toBeTruthy();
    expect(start.body.token).toBeUndefined();
    const events = await db.securityTransaction((q) =>
      q('SELECT actor, subject, action FROM security_events WHERE action=?', [
        'owner activation authorized: owner-01',
      ]),
    );
    expect(events).toEqual([
      { actor: 'system owner', subject: 'admin', action: 'owner activation authorized: owner-01' },
    ]);
    const finish = await post('/auth/activate', {
      username: 'admin',
      code,
      password,
      enrollment: start.body.enrollment,
      totpCode: testCode(start.body.setupKey),
    });
    expect(finish.status).toBe(200);
    const [owner] = await db.securityTransaction((q) =>
      q('SELECT completed FROM owner_activation WHERE id=1'),
    );
    expect(owner.completed).toBe(1);
    await expect(activate()).rejects.toThrow();
  });
  test('production retires shipped credentials on disabled accounts without enabling them', async () => {
    const user = await db.getUserByUsername('NUP Joyce');
    await db.updateUser(user.id, { isActive: false });
    await require('../lib/seedUsers').retireDefaultPasswords();
    const migrated = await db.getUserById(user.id);
    expect(migrated.pending).toBe(1);
    expect(Boolean(migrated.isActive)).toBe(false);
    expect(migrated.password).toBe('!');
    expect(migrated.session_version).toBeGreaterThan(user.session_version);
  });
});
