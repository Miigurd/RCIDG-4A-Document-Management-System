const totp = require('../lib/totp');

test('matches the final six digits of the RFC 6238 SHA-1 test vector', () => {
  expect(totp.codeAt(Buffer.from('12345678901234567890'), 1)).toBe('287082');
});

test('authenticator secrets are encrypted and bound to their account', () => {
  const stored = totp.seal('test-secret', 'user:1');
  expect(stored).not.toContain('test-secret');
  expect(totp.open(stored, 'user:1')).toBe('test-secret');
  expect(totp.open(stored, 'user:2')).toBeNull();
});
