import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { get, run } from './db.js';
import { shortId, token } from './lib/ids.js';

const SCRYPT_KEYLEN = 64;
const SESSION_DAYS = 30;
export const SESSION_COOKIE = 'ninety_session';

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password, stored) {
  try {
    const [scheme, salt, expected] = String(stored).split('$');
    if (scheme !== 'scrypt' || !salt || !expected) return false;
    const actual = scryptSync(password, salt, SCRYPT_KEYLEN).toString('hex');
    const a = Buffer.from(actual, 'hex');
    const b = Buffer.from(expected, 'hex');
    return a.length === b.length && timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export function validateSignup({ email, password, name }) {
  const errors = [];
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email ?? '').trim())) {
    errors.push('Enter a valid email address.');
  }
  if (String(password ?? '').length < 8) {
    errors.push('Password must be at least 8 characters.');
  }
  if (String(name ?? '').trim().length < 2) {
    errors.push('Tell us what to call you.');
  }
  return errors;
}

export function createUser({ email, password, name, role = 'creator', referralCode = null }) {
  const normalizedEmail = String(email).trim().toLowerCase();
  if (get('SELECT id FROM users WHERE email = ?', normalizedEmail)) {
    throw new Error('That email already has an account.');
  }

  // Resolve the referrer before insert so a bad code never blocks signup.
  let referredBy = null;
  if (referralCode) {
    const referrer = get('SELECT id FROM users WHERE referral_code = ?', String(referralCode).trim());
    if (referrer) referredBy = referrer.id;
  }

  const id = shortId('usr');
  run(
    `INSERT INTO users (id, email, password_hash, name, role, referral_code, referred_by, referred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    normalizedEmail,
    hashPassword(password),
    String(name).trim(),
    role,
    shortId('ref', 8),
    referredBy,
    referredBy ? new Date().toISOString() : null
  );
  return get('SELECT * FROM users WHERE id = ?', id);
}

export function authenticate(email, password) {
  const user = get('SELECT * FROM users WHERE email = ?', String(email ?? '').trim().toLowerCase());
  if (!user) {
    // Burn comparable time so a missing account is not detectable by timing.
    verifyPassword(password ?? '', `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`);
    return null;
  }
  return verifyPassword(password ?? '', user.password_hash) ? user : null;
}

export function startSession(userId) {
  const value = token(32);
  const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
  run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', value, userId, expires);
  return { value, expires };
}

export function userForSession(sessionToken) {
  if (!sessionToken) return null;
  const row = get(
    `SELECT u.* FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`,
    sessionToken
  );
  return row ?? null;
}

export function endSession(sessionToken) {
  if (sessionToken) run('DELETE FROM sessions WHERE token = ?', sessionToken);
}

export function purgeExpiredSessions() {
  run(`DELETE FROM sessions WHERE expires_at <= datetime('now')`);
}
