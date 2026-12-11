const crypto = require('node:crypto');
const request = require('supertest');
const { db } = require('../lib/db');
const totp = require('../lib/totp');

async function login(app, username, password) {
  const secret = crypto.randomBytes(20);
  const admin = await db.getUserByUsername(username);
  await db.securityTransaction((q) =>
    q('UPDATE users SET pending=0, totp_secret=?, totp_step=-1, session_version=session_version+1 WHERE id=?', [
      totp.seal(secret.toString('base64'), 'user:' + admin.id),
      admin.id,
    ]),
  );
  return request(app)
    .post('/auth/login')
    .send({
      username,
      password,
      totpCode: totp.codeAt(secret, totp.counter()),
    });
}

module.exports = (app) => login(app, 'admin', 'admin123');
module.exports.login = login;
