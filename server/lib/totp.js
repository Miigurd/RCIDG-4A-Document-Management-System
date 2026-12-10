const crypto = require('node:crypto');
const QRCode = require('qrcode');

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encryptionKey() {
  const value = process.env.DMS_TOTP_KEY || '';
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32 || key.toString('base64') !== value) {
    throw new Error('Set DMS_TOTP_KEY to a base64-encoded, 32-byte encryption key.');
  }
  return key;
}

function seal(value, context) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), nonce);
  cipher.setAAD(Buffer.from(context));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function open(value, context) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const bytes = Buffer.from(value, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey(), bytes.subarray(0, 12));
    decipher.setAAD(Buffer.from(context));
    decipher.setAuthTag(bytes.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]);
    return JSON.parse(plain.toString('utf8'));
  } catch {
    return null;
  }
}

function base32(bytes) {
  let buffer = 0;
  let bits = 0;
  let output = '';
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      output += alphabet[(buffer >>> bits) & 31];
    }
  }
  if (bits) output += alphabet[(buffer << (5 - bits)) & 31];
  return output;
}

function counter() {
  return Math.floor(Date.now() / 30000);
}

function codeAt(secret, step) {
  const input = Buffer.alloc(8);
  input.writeBigUInt64BE(BigInt(step));
  const mac = crypto.createHmac('sha1', secret).update(input).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

function match(secret, code, lastStep = -1) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const now = counter();
  for (const step of [now, now - 1, now + 1]) {
    if (
      step > lastStep &&
      crypto.timingSafeEqual(Buffer.from(codeAt(secret, step)), Buffer.from(code))
    ) {
      return step;
    }
  }
  return null;
}

async function enrollment(username, context) {
  const secret = crypto.randomBytes(20);
  const setupKey = base32(secret);
  const label = encodeURIComponent('DMS:' + username);
  const uri = `otpauth://totp/${label}?secret=${setupKey}&issuer=DMS&algorithm=SHA1&digits=6&period=30`;
  return {
    setupKey,
    qrCode: await QRCode.toDataURL(uri, { width: 220, margin: 2 }),
    enrollment: seal(
      { secret: secret.toString('base64'), expires: Date.now() + 5 * 60000 },
      context,
    ),
  };
}

module.exports = { encryptionKey, seal, open, counter, codeAt, match, enrollment };
