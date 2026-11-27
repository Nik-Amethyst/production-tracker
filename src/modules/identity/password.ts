import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

/** scrypt with Node's defaults (N=16384, r=8, p=1): `scrypt$<salt hex>$<key hex>`. */
const KEY_LEN = 64;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, KEY_LEN).toString('hex')}`;
}

/** False for a wrong password and for anything that is not a hash this function wrote. */
export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltHex, keyHex] = stored.split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex || keyHex.length !== KEY_LEN * 2) return false;
  const key = Buffer.from(keyHex, 'hex');
  return timingSafeEqual(scryptSync(password, Buffer.from(saltHex, 'hex'), KEY_LEN), key);
}
