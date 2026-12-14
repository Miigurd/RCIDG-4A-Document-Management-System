const { applyNetworkMode, startupUrl, transportOptions, zeroTierAddress } = require('../lib/transport');

const interfaces = {
  Ethernet: [{ address: '10.163.253.16', internal: false }],
  'ZeroTier One [test]': [
    { address: 'fe80::1', internal: false },
    { address: '169.254.1.1', internal: false },
    { address: '172.24.244.40', internal: false },
  ],
};

test('HTTP deployment derives the single permitted origin from the ZeroTier address', () => {
  const env = { DMS_NETWORK_MODE: 'zerotier-http', DMS_BIND_HOST: '172.24.244.40' };
  applyNetworkMode(env, []);
  expect(env.NODE_ENV).toBe('production');
  expect(env.ALLOWED_ORIGINS).toBe('http://172.24.244.40:5000');
  const options = transportOptions(env, __dirname, interfaces);
  expect(options.host).toBe(env.DMS_BIND_HOST);
  expect(options.origin.origin).toBe(env.ALLOWED_ORIGINS);
  expect(options.createListener).toBeNull();
  env.DMS_BIND_HOST = '10.163.253.16';
  expect(() => transportOptions(env, __dirname, interfaces)).toThrow(/local ZeroTier/);
  env.PORT = '5050';
  expect(() => applyNetworkMode(env, [])).toThrow(/5000/);
});

test('startup advertises only a ZeroTier IPv4 address for a network listener', () => {
  expect(startupUrl('0.0.0.0', 5000, null, interfaces)).toBe('http://172.24.244.40:5000');
  expect(startupUrl('172.24.244.40', 5001, null, interfaces)).toBe('http://172.24.244.40:5001');
  expect(startupUrl('10.163.253.16', 5000, null, interfaces)).toBeNull();
  expect(startupUrl('0.0.0.0', 5000, null, { Ethernet: interfaces.Ethernet })).toBeNull();
});

test('startup preserves localhost development and configured HTTPS origins', () => {
  expect(startupUrl('127.0.0.1', 5000, null, interfaces)).toBe('http://localhost:5000');
  const origin = new URL('https://dms.example.test:5000');
  expect(startupUrl('172.24.244.40', 5000, origin, interfaces)).toBe(origin.origin);
});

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
    DMS_ORIGIN: 'https://dms.example.test:5000',
    ALLOWED_ORIGINS: 'http://localhost:5000',
  };
  applyNetworkMode(env, ['--zerotier']);
  expect(env.ALLOWED_ORIGINS).toBe(env.DMS_ORIGIN);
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
    DMS_ORIGIN: 'https://dms.example.test:5000',
  };
  applyNetworkMode(env, ['--local-dev']);
  const options = transportOptions(env, __dirname);
  expect(env.NODE_ENV).toBe('development');
  expect(env.PORT).toBe('5050');
  expect(options.host).toBe('127.0.0.1');
  expect(options.origin.origin).toBe('http://localhost:5050');
  expect(options.createListener).toBeNull();
});
