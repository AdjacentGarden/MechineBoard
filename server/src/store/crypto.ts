import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PREFIX = 'enc:v1:';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class SecretCipher {
  private key: Buffer;

  constructor(keyFilePath: string) {
    const envKey = process.env.MECHINEBOARD_MASTER_KEY?.trim();
    if (envKey) {
      const buf = Buffer.from(envKey, 'hex');
      if (buf.length !== KEY_BYTES) {
        throw new Error(`Invalid MECHINEBOARD_MASTER_KEY length; expected ${KEY_BYTES * 2} hex chars`);
      }
      this.key = buf;
      return;
    }

    fs.mkdirSync(path.dirname(keyFilePath), { recursive: true });
    if (fs.existsSync(keyFilePath)) {
      const raw = fs.readFileSync(keyFilePath, 'utf8').trim();
      const buf = Buffer.from(raw, 'hex');
      if (buf.length !== KEY_BYTES) {
        throw new Error(`Invalid master key length in ${keyFilePath}; expected ${KEY_BYTES} bytes`);
      }
      this.key = buf;
    } else {
      this.key = crypto.randomBytes(KEY_BYTES);
      fs.writeFileSync(keyFilePath, this.key.toString('hex') + '\n', { mode: 0o600 });
      try {
        fs.chmodSync(keyFilePath, 0o600);
      } catch {
        // Ignore chmod errors on non-POSIX filesystems
      }
    }
  }

  isEncrypted(value: string | undefined): boolean {
    return typeof value === 'string' && value.startsWith(PREFIX);
  }

  encrypt(plaintext: string | undefined): string | undefined {
    if (plaintext === undefined || plaintext === '') return plaintext;
    if (this.isEncrypted(plaintext)) return plaintext;

    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv, { authTagLength: TAG_BYTES });
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${PREFIX}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  decrypt(value: string | undefined): string | undefined {
    if (value === undefined || value === '') return value;
    if (!this.isEncrypted(value)) return value;

    const payload = value.slice(PREFIX.length);
    const parts = payload.split(':');
    if (parts.length !== 3) {
      throw new Error('Corrupted encrypted secret payload');
    }
    const [ivHex, tagHex, dataHex] = parts;
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const encrypted = Buffer.from(dataHex, 'hex');

    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new Error('Invalid AES-GCM IV or auth tag length');
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', this.key, iv, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  }
}
