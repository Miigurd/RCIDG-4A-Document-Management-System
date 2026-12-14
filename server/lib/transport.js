const fs = require('node:fs');
const https = require('node:https');
const { X509Certificate } = require('node:crypto');
const { isIP } = require('node:net');
const { networkInterfaces } = require('node:os');
const path = require('node:path');

function configuredOrigin(value) {
  if (!value) return null;
  const url = URL.parse(value);
  if (
    !url ||
    url.origin !== value ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === 'localhost')) ||
    isIP(url.hostname.replace(/^\[|\]$/g, ''))
  ) {
    throw new Error('DMS_ORIGIN must be an exact HTTPS origin with a DNS name, or HTTP localhost.');
  }
  return url;
}

function isManagedIPv4(address) {
  return isIP(address) === 4 && !address.startsWith('127.') &&
    !address.startsWith('169.254.') && address !== '0.0.0.0';
}

function zeroTierAddresses(interfaces) {
  return Object.entries(interfaces)
    .filter(([name]) => /^(ZeroTier(?: |$)|zt[a-z0-9]+$)/i.test(name))
    .flatMap(([, addresses]) => addresses)
    .filter(entry => !entry.internal && isManagedIPv4(entry.address))
    .map(entry => entry.address);
}

function zeroTierAddress(address, interfaces = networkInterfaces()) {
  if (!isManagedIPv4(address)) {
    throw new Error('Set DMS_BIND_HOST to the server’s managed ZeroTier IPv4 address.');
  }
  if (!zeroTierAddresses(interfaces).includes(address)) {
    throw new Error('DMS_BIND_HOST is not assigned to a local ZeroTier interface.');
  }
  return address;
}

function startupUrl(host, port, origin, interfaces = networkInterfaces()) {
  if (origin) return origin.origin;
  if (host === 'localhost' || host.startsWith('127.')) return `http://localhost:${port}`;
  const addresses = zeroTierAddresses(interfaces);
  const address = host === '0.0.0.0' ? addresses[0] : addresses.find(value => value === host);
  return address ? `http://${address}:${port}` : null;
}

function applyNetworkMode(env, args) {
  if (args.includes('--local-dev')) {
    const port = Number(env.DMS_DEV_PORT || 5000);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid DMS_DEV_PORT.');
    Object.assign(env, {
      NODE_ENV: 'development',
      DMS_NETWORK_MODE: 'local',
      PORT: String(port),
      DMS_BIND_HOST: '127.0.0.1',
      DMS_TLS_CERT: '',
      DMS_TLS_KEY: '',
      DMS_ORIGIN: `http://localhost:${port}`,
      ALLOWED_ORIGINS: `http://localhost:${port}`,
    });
    return;
  }
  if (args.includes('--zerotier')) env.DMS_NETWORK_MODE = 'zerotier';
  if (env.DMS_NETWORK_MODE === 'zerotier-http') {
    if (env.PORT && env.PORT !== '5000') throw new Error('ZeroTier HTTP requires PORT=5000.');
    env.PORT = '5000';
    env.DMS_ORIGIN = `http://${env.DMS_BIND_HOST}:5000`;
  }
  if (['zerotier', 'zerotier-http'].includes(env.DMS_NETWORK_MODE)) {
    env.NODE_ENV = 'production';
    env.ALLOWED_ORIGINS = env.DMS_ORIGIN || '';
  }
}

function transportOptions(env, serverDir, interfaces) {
  if (env.DMS_NETWORK_MODE === 'zerotier-http') {
    const host = zeroTierAddress(env.DMS_BIND_HOST, interfaces);
    return { host, origin: new URL(`http://${host}:5000`), createListener: null };
  }
  const origin = configuredOrigin(env.DMS_ORIGIN);
  const host = env.DMS_BIND_HOST || '127.0.0.1';
  const certPath = env.DMS_TLS_CERT;
  const keyPath = env.DMS_TLS_KEY;
  if (env.DMS_NETWORK_MODE === 'zerotier') {
    zeroTierAddress(host, interfaces);
    if (!certPath || !keyPath || origin?.protocol !== 'https:' ||
      !origin.hostname.includes('.') || origin.hostname.endsWith('.localhost')) {
      throw new Error('ZeroTier deployment requires direct HTTPS and a private DNS hostname.');
    }
  }
  if (!certPath && !keyPath) return { host, origin, createListener: null };
  if (!certPath || !keyPath || origin?.protocol !== 'https:') {
    throw new Error('Direct HTTPS requires DMS_TLS_CERT, DMS_TLS_KEY, and an HTTPS DMS_ORIGIN.');
  }
  const port = Number(env.PORT || 5000);
  if (port !== 0 && Number(origin.port || 443) !== port) {
    throw new Error('Direct HTTPS requires PORT to match the DMS_ORIGIN port.');
  }
  const cert = fs.readFileSync(path.resolve(serverDir, certPath));
  const key = fs.readFileSync(path.resolve(serverDir, keyPath));
  const leaf = new X509Certificate(cert);
  if (
    !leaf.checkHost(origin.hostname, { subject: 'never' }) ||
    Date.now() < Date.parse(leaf.validFrom) ||
    Date.now() >= Date.parse(leaf.validTo)
  ) {
    throw new Error('The TLS certificate must be valid and cover the DMS_ORIGIN hostname.');
  }
  return {
    host,
    origin,
    createListener: (app) => https.createServer({ cert, key, minVersion: 'TLSv1.2' }, app),
  };
}

module.exports = { applyNetworkMode, configuredOrigin, startupUrl, transportOptions, zeroTierAddress };
