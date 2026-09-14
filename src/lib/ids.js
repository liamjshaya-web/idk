import { randomBytes, randomUUID } from 'node:crypto';

const ALPHABET = '23456789abcdefghjkmnpqrstuvwxyz'; // no look-alike characters

/** Short, URL-safe, unambiguous public id, e.g. "prod_k3f9x2mq". */
export function shortId(prefix, length = 10) {
  const bytes = randomBytes(length);
  let out = '';
  for (const byte of bytes) out += ALPHABET[byte % ALPHABET.length];
  return prefix ? `${prefix}_${out}` : out;
}

/** High-entropy secret for sessions and download links. */
export function token(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function uuid() {
  return randomUUID();
}

export function slugify(input, fallback = 'untitled') {
  const slug = String(input ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return slug || fallback;
}
