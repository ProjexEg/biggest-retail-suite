import crypto from 'node:crypto';

/**
 * Encrypted backup envelope.
 *  RSB2 (current): 'RSB2' | salt(16) | iv(12) | tag(16) | ciphertext — key = scrypt(secret, salt), AES-256-GCM.
 *  RSB1 (legacy, still readable): 'RSB1' | iv(12) | tag(16) | ciphertext — key = sha256(secret).
 * GCM authenticates the whole payload, so any bit flip or a wrong key fails with an error instead of producing garbage.
 */
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

function requireSecret(secret: string) {
  if (secret.length < 32) throw new Error('BACKUP_ENCRYPTION_KEY must contain at least 32 characters.');
}

export function encryptEnvelope(secret: string, plain: Buffer): Buffer {
  requireSecret(secret);
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.scryptSync(secret, salt, 32, SCRYPT);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([Buffer.from('RSB2'), salt, iv, cipher.getAuthTag(), body]);
}

export function decryptEnvelope(secret: string, envelope: Buffer): Buffer {
  requireSecret(secret);
  const magic = envelope.subarray(0, 4).toString('ascii');
  try {
    if (magic === 'RSB2' && envelope.length >= 48) {
      const salt = envelope.subarray(4, 20), iv = envelope.subarray(20, 32), tag = envelope.subarray(32, 48), body = envelope.subarray(48);
      const decipher = crypto.createDecipheriv('aes-256-gcm', crypto.scryptSync(secret, salt, 32, SCRYPT), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]);
    }
    if (magic === 'RSB1' && envelope.length >= 32) {
      const iv = envelope.subarray(4, 16), tag = envelope.subarray(16, 32), body = envelope.subarray(32);
      const decipher = crypto.createDecipheriv('aes-256-gcm', crypto.createHash('sha256').update(secret, 'utf8').digest(), iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]);
    }
  } catch {
    throw new Error('النسخة مش قابلة للفك: مفتاح التشفير غلط أو الملف تالف.');
  }
  throw new Error('الملف ده مش نسخة احتياطية بالشكل الصح (الترويسة غلط).');
}
