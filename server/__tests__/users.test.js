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
  const password = 'Eight88!';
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
  test('MC can deactivate and activate an account with a legacy section assignment', async () => {
    const section = JSON.stringify(['OPN', 'OPN/PCR']);
    const user = await db.createUser({ username: 'legacy-section-user', role: 'SECTION', section, password: '!' });

    const response = await request(app).put('/users/' + user.id)
      .set('Authorization', 'Bearer ' + mc)
      .send({ isActive: 0 });

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({ section, isActive: false });
    expect(await db.getUserById(user.id)).toMatchObject({ section, isActive: 0 });

    const activated = await request(app).put('/users/' + user.id)
      .set('Authorization', 'Bearer ' + mc)
      .send({ isActive: 1 });

    expect(activated.status).toBe(200);
    expect(activated.body.user).toMatchObject({ section, isActive: true });
    expect(await db.getUserById(user.id)).toMatchObject({ section, isActive: 1 });
  });
  test.each(['MC', 'SECTION'])(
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
      if (role === 'MC') {
        const rejectedDefault = await post('/auth/activate', { ...fields, password: 'admin123' });
        expect(rejectedDefault.status).toBe(400);
        expect(rejectedDefault.body.error).toMatch(/different from the default password/i);
        expect(rejectedDefault.body.enrollment).toBeUndefined();
      }
      const setup = (await post('/auth/activate', fields)).body;
      expect(setup.qrCode).toEqual(expect.stringContaining('data:image/png;base64,'));
      expect(setup.token).toBeUndefined();
      expect((await db.getUserById(invite.body.user.id)).pending).toBe(1);
      const completion = {
        ...fields,
        enrollment: setup.enrollment,
        totpCode: testCode(setup.setupKey),
      };
      if (role === 'MC') {
        const tooShort = await post('/auth/activate', { ...completion, password: 'Short7!' });
        expect(tooShort.status).toBe(400);
        expect(tooShort.body.error).toMatch(/at least 8 characters/i);
      }
      const results = await Promise.all([
        post('/auth/activate', completion),
        post('/auth/activate', completion),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 400]);
      const backupCode = results.find((r) => r.status === 200).body.backupCode;
      expect(backupCode).toBeTruthy();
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
      const reset = { ...fields, code: backupCode, totpCode: nextCode(username) };
      expect((await post('/auth/reset', { ...reset, totpCode: '' })).status).toBe(403);
      const { status, body } = await post('/auth/reset', reset);
      expect(status).toBe(200);
      expect(body.backupCode).toBeTruthy();
      expect(body.backupCode).not.toBe(backupCode);
      expect((await post('/auth/reset', reset)).status).toBe(400);
    },
  );
  test.each(['MC', 'SECTION'])(
    '%s can retry a password change after an incorrect password or authenticator code',
    async (role) => {
      const username = 'change-password-' + role;
      const { body: invite } = await post('/users', { username, role, section: 'INVES' }, mc);
      const fields = { username, password, code: invite.code };
      const { body: setup } = await post('/auth/activate', fields);
      expect((await post('/auth/activate', {
        ...fields, enrollment: setup.enrollment, totpCode: testCode(setup.setupKey),
      })).status).toBe(200);
      enrolled.set(username, setup.setupKey);
      const { body: login } = await post('/auth/login', { username, password, totpCode: nextCode(username) });
      const token = login.token;
      expect(token).toBeTruthy();

      const change = { currentPassword: password, password: password + '2', totpCode: nextCode(username) };
      const acceptedCodes = [-1, 0, 1].map((step) => testCode(setup.setupKey, step));
      const wrongCode = ['000000', '111111', '222222', '333333'].find((code) => !acceptedCodes.includes(code));
      const wrongPassword = await post('/auth/change-password', { ...change, currentPassword: 'incorrect' }, token);
      expect(wrongPassword.status).toBe(403);
      expect(wrongPassword.body.error).toBe('Current password is incorrect.');
      const wrongAuthenticator = await post('/auth/change-password', { ...change, totpCode: wrongCode }, token);
      expect(wrongAuthenticator.status).toBe(403);
      expect(wrongAuthenticator.body.error).toBe('Invalid or already used authenticator code.');
      expect((await post('/auth/refresh', {}, token)).status).toBe(200);

      expect((await post('/auth/change-password', change, token)).status).toBe(200);
      expect((await post('/auth/refresh', {}, token)).status).toBe(401);
      expect((await post('/auth/login/start', { username, password })).status).toBe(401);
      const signIn = await post('/auth/login', { username, password: change.password, totpCode: nextCode(username) });
      expect(signIn.body.user.role).toBe(role);
    },
  );
  test('only staff can turn the authenticator on and off from a signed-in session', async () => {
    const url = '/auth/authenticator';
    for (const action of ['enable', 'disable']) {
      const denied = await post(url, { action }, mc);
      expect(denied.status).toBe(403);
      expect(denied.body.error).toMatch(/required for MC/);
    }

    const username = 'staff-authenticator-settings';
    const { body: invite } = await post('/users', { username, role: 'SECTION', section: 'INTEL' }, mc);
    const activated = await post('/auth/activate', {
      username, password, code: invite.code, skipAuthenticator: true,
    });
    expect(activated.status).toBe(200);
    const initial = await db.getUserById(invite.user.id);
    const { body: login } = await post('/auth/login/start', { username, password });
    expect(login.token).toBeTruthy();

    const enable = { action: 'enable', currentPassword: password };
    expect((await post(url, { ...enable, currentPassword: 'wrong' }, login.token)).status).toBe(403);
    const { body: setup } = await post(url, enable, login.token);
    expect(setup.enrollment).toBeTruthy();
    expect((await db.getUserById(invite.user.id)).totp_secret).toBeNull();
    expect((await post(url, { ...enable, enrollment: setup.enrollment, totpCode: '' }, login.token)).status).toBe(403);
    const enabled = await post(url, {
      ...enable, enrollment: setup.enrollment, totpCode: testCode(setup.setupKey),
    }, login.token);
    expect(enabled.status).toBe(200);
    expect((await post('/auth/refresh', {}, login.token)).status).toBe(401);

    const { body: authStart } = await post('/auth/login/start', { username, password });
    expect(authStart.challenge).toBeTruthy();
    enrolled.set(username, setup.setupKey);
    const { body: enrolledLogin } = await post('/auth/login', {
      username, challenge: authStart.challenge, totpCode: nextCode(username),
    });
    expect(enrolledLogin.user.authenticatorEnabled).toBe(true);

    const disable = { action: 'disable', currentPassword: password };
    expect((await post(url, disable, enrolledLogin.token)).status).toBe(403);
    expect((await post(url, { ...disable, totpCode: nextCode(username) }, enrolledLogin.token)).status).toBe(200);
    expect((await post('/auth/refresh', {}, enrolledLogin.token)).status).toBe(401);
    expect(await db.getUserById(invite.user.id)).toMatchObject({
      totp_secret: null, totp_step: -1, pending: 0, backup_hash: initial.backup_hash,
    });
    const { body: afterDisable } = await post('/auth/login/start', { username, password });
    expect(afterDisable.token).toBeTruthy();
    expect(afterDisable.user.authenticatorEnabled).toBe(false);
  });

  test('MC cannot skip enrollment or sign in using just the password', async () => {
    const username = 'mc-mandatory-authenticator';
    const { body: invite } = await post('/users', { username, role: 'MC' }, mc);
    const activation = { username, password, code: invite.code };
    const { body: setup } = await post('/auth/activate', activation);
    expect(setup.canSkipAuthenticator).toBe(false);
    expect((await post('/auth/activate', { ...activation, skipAuthenticator: true })).status).toBe(403);
    expect((await post('/auth/login/start', { username, password })).status).toBe(401);
    expect((await post('/auth/activate', {
      ...activation, enrollment: setup.enrollment, totpCode: testCode(setup.setupKey),
    })).status).toBe(200);
    const { body: login } = await post('/auth/login/start', { username, password });
    expect(login.challenge).toBeTruthy();
    expect(login.token).toBeUndefined();
    expect((await post('/auth/login', { username, challenge: login.challenge })).status).toBe(403);
  });

  test.each(['SECTION', 'VIEWER'])('%s can activate and change a password without an authenticator', async (role) => {
    const username = 'password-only-' + role;
    const { body: invite } = await post('/users', { username, role, section: 'INTEL' }, mc);
    const activation = { username, password, code: invite.code };
    const initial = await post('/auth/activate', activation);
    if (role === 'SECTION') expect(initial.body.canSkipAuthenticator).toBe(true);
    else expect(initial.body.enrollment).toBeUndefined();
    const activated = role === 'VIEWER'
      ? initial
      : await post('/auth/activate', { ...activation, skipAuthenticator: true });
    expect(activated.status).toBe(200);
    expect(activated.body).toMatchObject({ backupCode: expect.any(String), authenticatorEnabled: false });
    expect((await post('/auth/activate', { ...activation, skipAuthenticator: true })).status).toBe(400);
    expect((await post('/auth/login/start', { username, password: 'wrong' })).status).toBe(401);
    const { body: login } = await post('/auth/login/start', { username, password });
    expect(login.user).toMatchObject({ role, authenticatorEnabled: false });
    expect(login.challenge).toBeUndefined();
    expect((await post('/auth/refresh', {}, login.token)).status).toBe(200);
    const reset = await post('/auth/reset', {
      username, code: activated.body.backupCode, password: password + '2',
    });
    expect(reset.status).toBe(403);
    expect(reset.body.error).toMatch(/Contact MC/);
    const newPassword = password + '2';
    const changed = await post('/auth/change-password', { currentPassword: password, password: newPassword }, login.token);
    expect(changed.status).toBe(200);
    expect((await post('/auth/refresh', {}, login.token)).status).toBe(401);
    const signedIn = await post('/auth/login/start', { username, password: newPassword });
    expect(signedIn.body.token).toBeTruthy();

    if (role === 'SECTION') {
      const enroll = { username, currentPassword: newPassword, code: activated.body.backupCode };
      const { body: replacement } = await post('/auth/replace-authenticator', enroll);
      expect(replacement.enrollment).toBeTruthy();
      const result = await post('/auth/replace-authenticator', {
        ...enroll, enrollment: replacement.enrollment, totpCode: testCode(replacement.setupKey),
      });
      expect(result.body).toMatchObject({ authenticatorEnabled: true, backupCode: expect.any(String) });
      expect((await post('/auth/refresh', {}, signedIn.body.token)).status).toBe(401);
      expect((await post('/auth/login/start', { username, password: newPassword })).body.challenge).toBeTruthy();
    } else {
      const promoted = await request(app).put('/users/' + invite.user.id)
        .set('Authorization', 'Bearer ' + mc).send({ role: 'MC' });
      expect(promoted.body.user).toMatchObject({ role: 'MC', pending: 1, authenticatorEnabled: false });
      expect((await post('/auth/refresh', {}, signedIn.body.token)).status).toBe(401);
      expect((await post('/auth/login/start', { username, password: newPassword })).status).toBe(401);
      const { body: reissued } = await post('/users/' + invite.user.id + '/code', {}, mc);
      expect((await post('/auth/activate', {
        ...activation, code: reissued.code, skipAuthenticator: true,
      })).status).toBe(403);
    }
  });

  test('rejects administrative password assignment, legacy recovery, and self-reactivation', async () => {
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
    const url = '/users/' + u.id + '/code';
    expect((await post(url, {}, mc)).status).toBe(400);
    expect((await post(url, { replaceAuthenticator: true }, mc)).status).toBe(400);
    expect((await post(url, { action: 'reactivate' }, mc)).status).toBe(403);
    expect((await post('/users', { role: 'MC', username: 'x' })).status).toBe(401);
  });
  test('expired activation codes cannot be redeemed', async () => {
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
    const { body: invite } = await post('/users', { username, role: 'SECTION', section: 'INVES' }, mc);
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
  test.each(['replace-authenticator', 'reset'])('reissued saved codes work for %s and replace the previous code', async (purpose) => {
    const username = 'reissue-' + purpose;
    const { body: invite } = await post('/users', { username, role: 'MC' }, mc);
    const fields = { username, code: invite.code, password };
    const { body: setup } = await post('/auth/activate', fields);
    const activated = await post('/auth/activate', {
      ...fields,
      enrollment: setup.enrollment,
      totpCode: testCode(setup.setupKey),
    });
    expect(activated.status).toBe(200);
    const original = await db.getUserById(invite.user.id);
    const reissued = await post('/users/' + invite.user.id + '/code', { action: 'reissue-recovery-code' }, mc);
    expect(reissued.status).toBe(200);
    expect(reissued.body).toEqual({ code: expect.any(String) });
    expect(await db.getUserById(invite.user.id)).toMatchObject({
      password: original.password,
      totp_secret: original.totp_secret,
      session_version: original.session_version,
    });
    const url = '/auth/' + purpose;
    enrolled.set(username, setup.setupKey);
    const newPassword = password + '1';
    const attempt = { username, currentPassword: password, password: newPassword, totpCode: nextCode(username) };
    expect((await post(url, { ...attempt, code: activated.body.backupCode })).status).toBeGreaterThanOrEqual(400);
    const fieldsWithCode = { ...attempt, code: reissued.body.code };
    let completion = fieldsWithCode;
    if (purpose === 'replace-authenticator') {
      const replacement = await post(url, fieldsWithCode);
      expect(replacement.body.enrollment).toBeTruthy();
      completion = {
        ...fieldsWithCode,
        enrollment: replacement.body.enrollment,
        totpCode: testCode(replacement.body.setupKey),
      };
      enrolled.set(username, replacement.body.setupKey);
    }
    const done = await post(url, completion);
    expect(done.status).toBe(200);
    expect(done.body.backupCode).toBeTruthy();
    expect(done.body.backupCode).not.toBe(reissued.body.code);
    expect((await post(url, completion)).status).toBeGreaterThanOrEqual(400);
    const stored = await db.getUserById(invite.user.id);
    if (purpose === 'reset') expect(stored.totp_secret).toBe(original.totp_secret);
    else expect(stored.password).toBe(original.password);
    expect(
      (await post('/auth/login', {
        username,
        password: purpose === 'reset' ? newPassword : password,
        totpCode: nextCode(username),
      })).status,
    ).toBe(200);
  });
  test.each(['MC', 'SECTION'])('MC can reactivate an existing %s with the standard activation flow', async (role) => {
    const username = 'reactivate-' + role;
    const { body: invite } = await post('/users', { username, role, section: 'INVES' }, mc);
    const fields = { username, code: invite.code, password };
    const { body: setup } = await post('/auth/activate', fields);
    const initial = await post('/auth/activate', {
      ...fields, enrollment: setup.enrollment, totpCode: testCode(setup.setupKey),
    });
    expect(initial.status).toBe(200);
    enrolled.set(username, setup.setupKey);
    const { body: challenge } = await post('/auth/login/start', { username, password });
    expect(challenge.challenge).toBeTruthy();
    const { body: session } = await post('/auth/login', { username, ...challenge, totpCode: nextCode(username) });
    expect(session.token).toBeTruthy();
    const url = '/users/' + invite.user.id + '/code';
    const reactivation = await post(url, { action: 'reactivate' }, mc);
    expect(reactivation.status).toBe(200);
    expect(await db.getUserById(invite.user.id)).toMatchObject({
      pending: 1, password: '!', totp_secret: null, totp_step: -1, backup_hash: null,
    });
    expect((await post('/auth/refresh', {}, session.token)).status).toBe(401);
    expect((await post('/auth/reset', { ...fields, code: initial.body.backupCode })).status).toBe(400);
    expect((await post('/auth/login', { username, ...challenge, totpCode: nextCode(username) })).status).toBe(401);

    const newFields = { username, code: reactivation.body.code, password: password + '2' };
    const { body: replacement } = await post('/auth/activate', newFields);
    expect(replacement.setupKey).not.toBe(setup.setupKey);
    const completion = {
      ...newFields, enrollment: replacement.enrollment, totpCode: testCode(replacement.setupKey),
    };
    const done = await post('/auth/activate', completion);
    expect(done.status).toBe(200);
    expect(done.body.backupCode).toEqual(expect.any(String));
    expect(done.body.backupCode).not.toBe(initial.body.backupCode);
    expect((await post('/auth/activate', completion)).status).toBe(400);
    expect((await post('/auth/login/start', { username, password })).status).toBe(401);
    enrolled.set(username, replacement.setupKey);
    expect((await post('/auth/login', {
      username, password: newFields.password, totpCode: nextCode(username),
    })).body.user.role).toBe(role);
  });
  test('an already enrolled viewer can sign in again using only a password', async () => {
    const username = 'enrolled-viewer';
    const { body: invite } = await post('/users', { username, role: 'VIEWER' }, mc);
    expect((await post('/auth/activate', { username, password, code: invite.code })).status).toBe(200);
    const sealed = totp.seal('JBSWY3DPEHPK3PXP', 'user:' + invite.user.id);
    await db.securityTransaction(q =>
      q('UPDATE users SET totp_secret=? WHERE id=?', [sealed, invite.user.id]),
    );

    const first = await post('/auth/login/start', { username, password });
    expect(first.body.token).toBeTruthy();
    expect(first.body.challenge).toBeUndefined();
    expect((await post('/auth/logout', {}, first.body.token)).status).toBe(200);
    expect((await post('/auth/login', { username, password })).body.token).toBeTruthy();
    expect((await db.getUserById(invite.user.id)).totp_secret).toBe(sealed);
  });
  test('promotion revokes old sessions and keeps the required authenticator', async () => {
    const login = await post('/auth/login', {
      username: 'new-SECTION',
      password,
      totpCode: nextCode('new-SECTION'),
    });
    const u = await db.getUserByUsername('new-SECTION');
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
    await expect(performAction('owner-reactivate', 'admin', 'case-test', 'system owner'))
      .rejects.toThrow('Another enrolled MC');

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
    enrolled.set('admin', start.body.setupKey);
  });

  test('the authorized owner can repair the retired admin password once with the existing authenticator', async () => {
    const { performAction } = require('../scripts/account-officer');
    const { audit } = require('../lib/accountSecurity');
    const admin = await db.getUserByUsername('admin');
    const approve = (operator = 'system owner', username = 'admin') =>
      performAction('owner-password-reset', username, 'incident-01', operator);
    await expect(approve('system owner', 'NUP San Pedro')).rejects.toThrow(/limited/);
    await expect(approve()).rejects.toThrow(/retired admin password/);

    await db.securityTransaction(async (q) => {
      await q(
        "UPDATE users SET password='!',pending=1,session_version=session_version+1 WHERE id=?",
        [admin.id],
      );
      await audit(q, 'system', 'admin', 'default password retired');
    });
    await expect(approve('another officer')).rejects.toThrow(/audited owner activation/);
    const { code } = await approve();
    await expect(approve()).rejects.toThrow(/valid code/);
    const data = { username: 'admin', code, password: 'Fresh password test' };
    expect((await post('/auth/reset', data)).status).toBe(403);
    const result = await post('/auth/reset', { ...data, totpCode: nextCode('admin') });
    expect(result.status).toBe(200);
    expect(result.body.backupCode).toBeTruthy();
    expect(await db.getUserById(admin.id)).toMatchObject({
      pending: 0,
      totp_secret: admin.totp_secret,
    });
    expect((await post('/auth/reset', { ...data, totpCode: nextCode('admin') })).status).toBe(400);
    const [record] = await db.securityTransaction((q) =>
      q('SELECT completed FROM owner_password_reset WHERE id=1'),
    );
    expect(record.completed).toBe(1);
    const [event] = await db.securityTransaction((q) =>
      q('SELECT actor FROM security_events WHERE subject=? AND action=?', [
        'admin',
        'one-time owner password reset completed',
      ]),
    );
    expect(event.actor).toBe('system owner');
  });
  test('a user whose shipped password is retired can recover with their saved code and authenticator', async () => {
    const crypto = require('node:crypto');
    const username = 'NUP San Pedro';
    const user = await db.getUserByUsername(username);
    const seed = crypto.randomBytes(20);
    const code = crypto.randomBytes(24).toString('base64url');
    const backupHash = crypto.createHash('sha256').update(code).digest('hex');
    const sealed = totp.seal(seed.toString('base64'), 'user:' + user.id);
    const disabledUser = await db.getUserByUsername('NUP Joyce');
    await db.updateUser(disabledUser.id, { isActive: false });
    await db.securityTransaction((q) =>
      q('UPDATE users SET totp_secret=?,backup_hash=? WHERE id=?', [sealed, backupHash, user.id]),
    );
    await require('../lib/seedUsers').retireDefaultPasswords();
    expect(await db.getUserById(user.id)).toMatchObject({ pending: 1, password: '!' });
    const disabled = await db.getUserById(disabledUser.id);
    expect(disabled).toMatchObject({ pending: 1, password: '!' });
    expect(Boolean(disabled.isActive)).toBe(false);
    expect(disabled.session_version).toBeGreaterThan(disabledUser.session_version);
    expect((await post('/auth/login/start', { username, password: 'password' })).status).toBe(401);

    const payload = { username, code, password, totpCode: totp.codeAt(seed, totp.counter()) };
    expect((await post('/auth/reset', { ...payload, code: 'wrong' })).status).toBe(400);
    expect((await post('/auth/reset', { ...payload, totpCode: '' })).status).toBe(403);
    const recovered = await post('/auth/reset', payload);
    expect(recovered.status).toBe(200);
    expect(recovered.body.backupCode).toBeTruthy();
    expect(recovered.body.backupCode).not.toBe(code);
    expect(await db.getUserById(user.id)).toMatchObject({ pending: 0, totp_secret: sealed });
    expect((await post('/auth/reset', payload)).status).toBe(400);
    expect((await post('/auth/login/start', { username, password })).body.challenge).toBeTruthy();
  });

  test('the system owner can reactivate the last MC with an audited, expiring activation code', async () => {
    const { performAction } = require('../scripts/account-officer');
    const crypto = require('node:crypto');
    const authorize = (username) => performAction('owner-reactivate', username, 'lockout-01', 'system owner');
    await expect(authorize('NUP San Pedro')).rejects.toThrow('An enabled MC account is required.');
    const username = 'admin';
    const original = await db.getUserByUsername(username);
    const outcomes = await Promise.allSettled([authorize(username), authorize(username)]);
    const successful = outcomes.filter((outcome) => outcome.status === 'fulfilled');
    expect(successful).toHaveLength(1);
    expect(outcomes.find((outcome) => outcome.status === 'rejected').reason.message)
      .toMatch(/valid activation code/);
    const { code, expires } = successful[0].value;
    const [event] = await db.securityTransaction((q) =>
      q("SELECT actor, subject FROM security_events WHERE action='owner reactivation approved: lockout-01'"),
    );
    expect(event).toEqual({ actor: 'system owner', subject: username });
    expect(Date.parse(expires) - Date.now()).toBe(30 * 60000);
    expect(await db.getUserById(original.id)).toMatchObject({
      pending: 1, session_version: original.session_version + 1,
    });
    await db.securityTransaction((q) => q('UPDATE account_codes SET expires=? WHERE user_id=?', [
      new Date(0).toISOString(), original.id,
    ]));
    const { code: retry } = await authorize(username);
    expect(retry).not.toBe(code);
    expect((await post('/auth/activate', { username, password, code })).status).toBe(400);
    const fields = { username, password, code: retry };
    const { body: start } = await post('/auth/activate', fields);
    expect(start.enrollment).toBeTruthy();
    const result = await post('/auth/activate', {
      ...fields, enrollment: start.enrollment, totpCode: testCode(start.setupKey),
    });
    expect(result.status).toBe(200);
    expect((await db.getUserById(original.id)).backup_hash)
      .toBe(crypto.createHash('sha256').update(result.body.backupCode).digest('hex'));
  });
});
