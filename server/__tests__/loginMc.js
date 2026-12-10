const crypto = require('node:crypto');
const request = require('supertest');
const { isoCBOR } = require('@simplewebauthn/server/helpers');
const { db } = require('../lib/db');

module.exports = async function loginMc(app) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = new Map([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, Buffer.from(jwk.x, 'base64url')],
    [-3, Buffer.from(jwk.y, 'base64url')],
  ]);
  const id = crypto.randomBytes(32).toString('base64url');
  const keys = [{ id, publicKey: Buffer.from(isoCBOR.encode(cose)).toString('base64url'), counter: 0 }];
  await db.securityTransaction((q) =>
    q('UPDATE users SET keys_json=? WHERE username=?', [JSON.stringify(keys), 'admin']),
  );
  const body = { username: 'admin', password: 'admin123' };
  const first = await request(app).post('/auth/login').send(body);
  if (!first.body.options) return first;
  const client = Buffer.from(
    JSON.stringify({
      type: 'webauthn.get',
      origin: 'http://localhost:3000',
      challenge: first.body.options.challenge,
    }),
  );
  const hash = (data) => crypto.createHash('sha256').update(data).digest();
  const auth = Buffer.concat([hash('localhost'), Buffer.from([5, 0, 0, 0, 1])]);
  const signature = crypto.sign('sha256', Buffer.concat([auth, hash(client)]), privateKey);
  return request(app)
    .post('/auth/login')
    .send({
      ...body,
      challengeId: first.body.challengeId,
      proof: {
        type: 'public-key',
        id,
        rawId: id,
        clientExtensionResults: {},
        response: {
          clientDataJSON: client.toString('base64url'),
          authenticatorData: auth.toString('base64url'),
          signature: signature.toString('base64url'),
        },
      },
    });
};
