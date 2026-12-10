const { applyNetworkMode, transportOptions, zeroTierAddress } = require('../lib/transport');

const interfaces = {
  'ZeroTier One [test]': [{ address: '172.24.244.40', internal: false }],
  Ethernet: [{ address: '10.163.253.16', internal: false }],
};

test('ZeroTier accepts only its assigned managed address', () => {
  expect(zeroTierAddress('172.24.244.40', interfaces)).toBe('172.24.244.40');
  expect(() => zeroTierAddress('10.163.253.16', interfaces)).toThrow(/local ZeroTier interface/);
  for (const host of ['0.0.0.0', '127.0.0.1', '169.254.1.1']) {
    expect(() => zeroTierAddress(host, interfaces)).toThrow(/managed ZeroTier IPv4/);
  }
});

test('deployment overrides legacy origins and fails closed when HTTPS is missing', () => {
  const env = {
    DMS_BIND_HOST: '172.24.244.40',
    WEBAUTHN_ORIGIN: 'https://dms.example.test:5000',
    ALLOWED_ORIGINS: 'http://localhost:5000',
  };
  applyNetworkMode(env, ['--zerotier']);
  expect(env.ALLOWED_ORIGINS).toBe(env.WEBAUTHN_ORIGIN);
  expect(env.NODE_ENV).toBe('production');
  expect(() => transportOptions(env, __dirname, interfaces)).toThrow(/requires direct HTTPS/);
});

test('local development overrides deployment bind, port, certificate paths and browser origin', () => {
  const env = {
    DMS_NETWORK_MODE: 'zerotier',
    DMS_BIND_HOST: '172.24.244.40',
    DMS_DEV_PORT: '5050',
    DMS_TLS_CERT: 'server.pem',
    DMS_TLS_KEY: 'private.pem',
    WEBAUTHN_ORIGIN: 'https://dms.example.test:5000',
  };
  applyNetworkMode(env, ['--local-dev']);
  const options = transportOptions(env, __dirname);
  expect(env.NODE_ENV).toBe('development');
  expect(env.PORT).toBe('5050');
  expect(options.host).toBe('127.0.0.1');
  expect(options.origin.origin).toBe('http://localhost:5050');
  expect(options.createListener).toBeNull();
});
