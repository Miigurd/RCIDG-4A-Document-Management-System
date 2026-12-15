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
    const resumed = await post('resume', token).expect(200);
    expect(resumed.body.user.username).toBe(username);
    expect(resumed.body.token).toBe(token);
    await post('heartbeat', token).expect(200);
    await start('password').expect(409);
    await post('logout', token).expect(200);
    await post('resume', token).expect(401);

    const expired = await start('password').expect(200);
    await db.securityTransaction(q => q('UPDATE login_challenges SET expires=? WHERE user_id=?', [new Date(0).toISOString(), user.id]));
    await finish(expired.body.challenge, code).expect(401);

    const stale = await start('password').expect(200);
    await db.securityTransaction(q => q('UPDATE users SET session_version=session_version+1 WHERE id=?', [user.id]));
    await finish(stale.body.challenge, code).expect(401);
  });

  describe('POST /auth/login', () => {
    test('idle tabs reserve the account and the last disconnect allows immediate sign-in elsewhere', async () => {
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
      await db.securityTransaction(q => q('UPDATE users SET active_until=0 WHERE id=?', [user.id]));
      const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 7 * 86400000);
      try {
        await request(app).post('/auth/heartbeat').set('Authorization', 'Bearer ' + first).expect(200);
        await request(app).get('/auth/verify').set('Authorization', 'Bearer ' + first).expect(200);
      } finally {
        clock.mockRestore();
      }
      const { io } = require('socket.io-client');
      const security = require('../lib/accountSecurity');
      const connections = jest.spyOn(security, 'trackConnection');
      const time = jest.spyOn(performance, 'now').mockReturnValue(performance.now());
      const minute = 60000;
      const advance = minutes => time.mockReturnValue(performance.now() + minutes * minute);
      const clients = [];
      async function openTab() {
        const client = io('http://127.0.0.1:' + server.address().port, {
          auth: { token: first }, transports: ['websocket'], forceNew: true, reconnection: false,
        });
        clients.push(client);
        await new Promise((resolve, reject) => client.once('connect', resolve).once('connect_error', reject));
        const socket = connections.mock.calls.at(-1)[0];
        return () => new Promise(resolve => {
          socket.once('disconnect', resolve);
          client.disconnect();
        });
      }
      try {
        const closeFirst = await openTab();
        const closeSecond = await openTab();
        await closeFirst();
        advance(1440);
        await start().expect(409);
        await closeSecond();
        const closeReconnected = await openTab();
        await start().expect(409);
        await closeReconnected();
        await request(app).post('/auth/login/start').send({ username, password: 'wrong' }).expect(401);
        await request(app).post('/auth/heartbeat').set('Authorization', 'Bearer ' + first).expect(200);
        const replacement = await start().expect(200);
        await start().expect(409);
        await request(app).post('/auth/logout').set('Authorization', 'Bearer ' + first).expect(401);
        await request(app).get('/auth/verify').set('Authorization', 'Bearer ' + replacement.body.token).expect(200);
        advance(1);
        await start().expect(200); // The replacement never opened its first socket.
        await request(app).get('/auth/verify').set('Authorization', 'Bearer ' + replacement.body.token).expect(401);
      } finally {
        clients.forEach(client => client.disconnect());
        connections.mockRestore();
        time.mockRestore();
      }
    });
    test('only a live credential resumes access and a cold start can only release its own prior session', async () => {
      const agent = request.agent(server);
      const login = await agent.post('/auth/login/start').send({ username: 'NUP Tala - INVES', password: 'password' }).expect(200);
      const { sessionId, token } = login.body;
      expect(login.headers['set-cookie']).toBeUndefined();
      expect(sessionId).toBeTruthy();
      await agent.post('/auth/resume').expect(401);
      await request(server).post('/auth/resume').set('X-DMS-Session', sessionId).expect(401);
      await agent.get('/records').expect(401);
      await agent.post('/auth/resume').set('X-DMS-Session', sessionId).expect(401);
      await agent.get('/records/99999/file').set('X-DMS-Session', sessionId).expect(401);
      const resume = await agent.post('/auth/resume').set('Authorization', 'Bearer ' + token).expect(200);
      expect(resume.body.sessionId).toBe(sessionId);
      expect(resume.body.token).toBe(token);
      await agent.get('/records/99999/file').set('Authorization', 'Bearer ' + token).expect(404);
      await agent.post('/auth/release').set('X-DMS-Session', sessionId).expect(200);
      await agent.post('/auth/resume').set('X-DMS-Session', sessionId).expect(401);
      await agent.get('/auth/verify').set('Authorization', 'Bearer ' + token).expect(401);
      const next = await agent.post('/auth/login/start').send({ username: 'NUP Tala - INVES', password: 'password' }).expect(200);
      await agent.post('/auth/release').set('X-DMS-Session', sessionId).expect(200);
      await agent.get('/auth/verify').set('Authorization', 'Bearer ' + next.body.token).expect(200);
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
