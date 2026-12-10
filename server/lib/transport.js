const fs = require('node:fs');
const https = require('node:https');
const { X509Certificate } = require('node:crypto');
const { isIP } = require('node:net');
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
    throw new Error('WEBAUTHN_ORIGIN must be an exact HTTPS origin with a DNS name, or HTTP localhost.');
  }
  return url;
}

function transportOptions(env, serverDir) {
  const origin = configuredOrigin(env.WEBAUTHN_ORIGIN);
  const host = env.DMS_BIND_HOST || '0.0.0.0';
  const certPath = env.DMS_TLS_CERT;
  const keyPath = env.DMS_TLS_KEY;
  if (!certPath && !keyPath) return { host, origin, createListener: null };
  if (!certPath || !keyPath || origin?.protocol !== 'https:') {
    throw new Error('Direct HTTPS requires DMS_TLS_CERT, DMS_TLS_KEY, and an HTTPS WEBAUTHN_ORIGIN.');
  }
  const port = Number(env.PORT || 5000);
  if (port !== 0 && Number(origin.port || 443) !== port) {
    throw new Error('Direct HTTPS requires PORT to match the WEBAUTHN_ORIGIN port.');
  }
  const cert = fs.readFileSync(path.resolve(serverDir, certPath));
  const key = fs.readFileSync(path.resolve(serverDir, keyPath));
  const leaf = new X509Certificate(cert);
  if (
    !leaf.checkHost(origin.hostname, { subject: 'never' }) ||
    Date.now() < Date.parse(leaf.validFrom) ||
    Date.now() >= Date.parse(leaf.validTo)
  ) {
    throw new Error('The TLS certificate must be valid and cover the WEBAUTHN_ORIGIN hostname.');
  }
  return {
    host,
    origin,
    createListener: (app) => https.createServer({ cert, key, minVersion: 'TLSv1.2' }, app),
  };
}

module.exports = { configuredOrigin, transportOptions };
