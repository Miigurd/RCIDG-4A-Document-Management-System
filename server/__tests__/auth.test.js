/**
 * Authentication API Tests
 * Tests login, token validation, and authentication middleware
 */

const request = require('supertest');
const { randomBytes } = require('node:crypto');

describe('Authentication API', () => {
  let app;
  let server;

  beforeAll(async () => {
    process.env.LOGIN_RATE_LIMIT = '150';
    // Import app after environment is set
    const appModule = require('../index');
    app = appModule.app;
    
    // Initialize server and database
    server = await appModule.startServer();
    
    // Wait for database initialization
    await new Promise(resolve => setTimeout(resolve, 500));
  });

  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
  });

  test('verifies the password before issuing a single-use authenticator challenge', async () => {
    const { db } = require('../lib/db');
    const totp = require('../lib/totp');
    const username = 'NUP Joyce';
    const user = await db.getUserByUsername(username);
    const seed = randomBytes(20);
    await db.securityTransaction(q => q(
      'UPDATE users SET totp_secret=?,totp_step=-1 WHERE id=?',
      [totp.seal(seed.toString('base64'), 'user:' + user.id), user.id],
    ));

    const start = password => request(app).post('/auth/login/start').send({ username, password });
    const finish = (challenge, totpCode) => request(app).post('/auth/login').send({ username, challenge, totpCode });
    const wrong = await start('wrong password').expect(401);
    expect(wrong.body).toEqual({ error: 'Invalid credentials' });
    const primary = await start('password').expect(200);
    expect(primary.body).toEqual({ challenge: expect.any(String) });
    const [stored] = await db.securityTransaction(q => q('SELECT digest FROM login_challenges WHERE user_id=?', [user.id]));
    expect(stored.digest).not.toBe(primary.body.challenge);
    await finish(primary.body.challenge, 'not a code').expect(403);

    const code = totp.codeAt(seed, totp.counter());
    const results = await Promise.all([finish(primary.body.challenge, code), finish(primary.body.challenge, code)]);
    expect(results.map(result => result.status).sort()).toEqual([200, 401]);
    const token = results.find(result => result.status === 200).body.token;
    await start('wrong password').expect(401);
    const conflict = await start('password').expect(409);
    expect(conflict.body.error).toMatch(/already signed in/);
    await request(app).post('/auth/heartbeat').set('Authorization', 'Bearer ' + token).expect(200);
    const post = (action, value) => request(app).post('/auth/' + action).set('Authorization', 'Bearer ' + value);
    await post('pagehide', token).expect(200);
    await request(app).get('/auth/verify').set('Authorization', 'Bearer ' + token).expect(401);
    const resumed = await post('resume', token).expect(200);
    expect(resumed.body.user.username).toBe(username);
    await post('resume', token).expect(401);
    await start('password').expect(409);
    const fastReload = await post('resume', resumed.body.token).expect(200);
    await post('pagehide', resumed.body.token).expect(401);
    await post('heartbeat', fastReload.body.token).expect(200);
    await post('logout', fastReload.body.token).expect(200);
    await post('resume', fastReload.body.token).expect(401);

    const expired = await start('password').expect(200);
    await db.securityTransaction(q => q('UPDATE login_challenges SET expires=? WHERE user_id=?', [new Date(0).toISOString(), user.id]));
    await finish(expired.body.challenge, code).expect(401);

    const stale = await start('password').expect(200);
    await db.securityTransaction(q => q('UPDATE users SET session_version=session_version+1 WHERE id=?', [user.id]));
    await finish(stale.body.challenge, code).expect(401);
  });

  describe('POST /auth/login', () => {
    test('password-only sessions have one winner and an abandoned session expires', async () => {
      const { db } = require('../lib/db');
      const username = 'NUP San Pedro';
      const user = await db.getUserByUsername(username);
      const start = () => request(app).post('/auth/login/start').send({ username, password: 'password' });
      const attempts = await Promise.all([start(), start()]);
      expect(attempts.map(r => r.status).sort()).toEqual([200, 409]);
      const first = attempts.find(r => r.status === 200).body.token;
      const row = await db.getUserById(user.id);
      expect(require('../lib/accountSecurity').sessionActive(row)).toBe(true);
      jest.isolateModules(() => {
        expect(require('../lib/accountSecurity').sessionActive(row)).toBe(false);
      });
      await request(app).post('/auth/pagehide').set('Authorization', 'Bearer ' + first).expect(200);
      const reopened = await start().expect(200);
      await request(app).post('/auth/resume').set('Authorization', 'Bearer ' + first).expect(401);
      await db.securityTransaction(q => q('UPDATE users SET active_until=0 WHERE id=?', [user.id]));
      await request(app).post('/auth/resume').set('Authorization', 'Bearer ' + reopened.body.token).expect(401);
      const replacement = await start().expect(200);
      await request(app).post('/auth/logout').set('Authorization', 'Bearer ' + first).expect(401);
      await request(app).get('/auth/verify').set('Authorization', 'Bearer ' + replacement.body.token).expect(200);
    });
    test('should reject login with missing credentials', async () => {
      const response = await request(app)
        .post('/auth/login')
        .send({});

      expect(response.status).toBe(400);
      expect(response.body.error).toBeDefined();
    });

    test('should reject login with invalid username', async () => {
      const response = await request(app)
        .post('/auth/login')
        .send({
          username: 'nonexistent',
          password: 'wrongpassword'
        });

      expect(response.status).toBe(401);
      expect(response.body.error).toMatch(/Invalid credentials/);
    });

    test('should reject login with wrong password', async () => {
      const response = await request(app)
        .post('/auth/login')
        .send({
          username: 'admin',
          password: 'wrongpassword'
        });

      expect(response.status).toBe(401);
      expect(response.body.error).toMatch(/Invalid credentials/);
    });

    test('should successfully login with correct credentials', async () => {
      const response = await require('./loginMc')(app);

      expect(response.status).toBe(200);
      expect(response.body.token).toBeDefined();
      expect(response.body.user).toBeDefined();
      expect(response.body.user.username).toBe('admin');
      expect(response.body.user.password).toBeUndefined(); // Password should not be returned
    });

    test('should return user role and section', async () => {
      const response = await require('./loginMc')(app);

      expect(response.status).toBe(200);
      expect(response.body.user.role).toBeDefined();
      expect(['MC', 'SECTION', 'VIEWER']).toContain(response.body.user.role);
    });
  });

  describe('GET /auth/verify', () => {
    let validToken;

    beforeAll(async () => {
      // Get a valid token
      const loginResponse = await require('./loginMc')(app);
      
      validToken = loginResponse.body.token;
    });

    test('should reject request without token', async () => {
      const response = await request(app)
        .get('/auth/verify');

      expect(response.status).toBe(401);
    });

    test('should reject request with invalid token', async () => {
      const response = await request(app)
        .get('/auth/verify')
        .set('Authorization', 'Bearer invalid-token');

      expect(response.status).toBe(401);
    });

    test('should reject request with malformed Authorization header', async () => {
      const response = await request(app)
        .get('/auth/verify')
        .set('Authorization', 'InvalidFormat');

      expect(response.status).toBe(401);
    });

    test('should verify valid token', async () => {
      const response = await request(app)
        .get('/auth/verify')
        .set('Authorization', `Bearer ${validToken}`);

      expect(response.status).toBe(200);
      expect(response.body.user).toBeDefined();
      expect(response.body.user.username).toBe('admin');
    });

    test('should include user details in verification', async () => {
      const response = await request(app)
        .get('/auth/verify')
        .set('Authorization', `Bearer ${validToken}`);

      expect(response.status).toBe(200);
      expect(response.body.user.id).toBeDefined();
      expect(response.body.user.role).toBeDefined();
      expect(response.body.user.password).toBeUndefined();
    });
  });

  describe('Protected Routes', () => {
    test('should reject access to /records without token', async () => {
      const response = await request(app)
        .get('/records');

      expect(response.status).toBe(401);
    });

    test('should reject access to /users without token', async () => {
      const response = await request(app)
        .get('/users');

      expect(response.status).toBe(401);
    });
  });
});
