import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

const dummySalt = randomBytes(16).toString('hex');
const dummyHash = Buffer.alloc(64);
export const canonicalUsername = (name: string) => name.trim().toLowerCase();
export const usernamePattern = /^[a-zA-Z0-9_.-]{3,40}$/;

function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + (await derive(password, salt)).toString('hex');
}

export async function passwordMatches(password: string, hash: string | null | undefined) {
  const [salt, hex] = hash?.split(':') ?? [];
  const expected = hex ? Buffer.from(hex, 'hex') : dummyHash;
  const actual = await derive(password, salt ?? dummySalt);
  return actual.length === expected.length && timingSafeEqual(actual, expected) && Boolean(hash);
}
