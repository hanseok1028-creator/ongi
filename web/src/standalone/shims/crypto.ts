/**
 * 단독(브라우저) 빌드용 node:crypto 셰임.
 * - randomUUID / randomBytes / randomInt / timingSafeEqual → Web Crypto(getRandomValues)
 * - scryptSync → 브라우저에는 동기 scrypt 가 없어 순수 TS SHA-256 반복 해시(KDF)로 대체한다.
 *   (로컬 기기 안에서만 쓰는 비밀번호 해시이며, 가입·로그인이 같은 셰임을 쓰므로 일관되게 동작한다.)
 */
import { Buf } from './buffer';

/* ── 순수 TS SHA-256 (동기) ───────────────────────────────── */
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const len = data.length;
  const bitLen = len * 8;
  const paddedLen = (((len + 9 + 63) >> 6) << 6);
  const buf = new Uint8Array(paddedLen);
  buf.set(data);
  buf[len] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i += 1) w[i] = view.getUint32(off + i * 4, false);
    for (let i = 16; i < 64; i += 1) {
      const a0 = w[i - 15];
      const a1 = w[i - 2];
      const s0 = ((a0 >>> 7) | (a0 << 25)) ^ ((a0 >>> 18) | (a0 << 14)) ^ (a0 >>> 3);
      const s1 = ((a1 >>> 17) | (a1 << 15)) ^ ((a1 >>> 19) | (a1 << 13)) ^ (a1 >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i += 1) outView.setUint32(i * 4, h[i], false);
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

const encoder = new TextEncoder();
const KDF_ROUNDS = 2048;

/** 동기 KDF: SHA-256 반복 해시로 keylen 바이트 키 파생 (서버 scryptSync 자리 대체) */
function scryptSync(password: string, salt: string, keylen: number): Buf {
  const pw = encoder.encode(String(password));
  const sl = encoder.encode(String(salt));
  let block = sha256Bytes(concatBytes(pw, sl, new Uint8Array([0, 0, 0, 1])));
  for (let r = 1; r < KDF_ROUNDS; r += 1) {
    block = sha256Bytes(concatBytes(block, pw, sl, new Uint8Array([r & 0xff, (r >> 8) & 0xff])));
  }
  const chunks: Uint8Array[] = [];
  let produced = 0;
  let counter = 0;
  while (produced < keylen) {
    const next = sha256Bytes(concatBytes(block, sl, pw, new Uint8Array([counter & 0xff, (counter >> 8) & 0xff])));
    chunks.push(next);
    produced += next.length;
    counter += 1;
  }
  const out = concatBytes(...chunks).subarray(0, keylen);
  const buf = new Buf(out.length);
  buf.set(out);
  return buf;
}

function randomBytes(n: number): Buf {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  const out = new Buf(n);
  out.set(bytes);
  return out;
}

function randomInt(min: number, max?: number): number {
  let lo = min;
  let hi = max;
  if (hi === undefined) {
    hi = lo;
    lo = 0;
  }
  const range = hi - lo;
  if (range <= 0) return lo;
  const arr = new Uint32Array(1);
  const limit = Math.floor(0x100000000 / range) * range;
  let v = 0;
  do {
    globalThis.crypto.getRandomValues(arr);
    v = arr[0];
  } while (v >= limit);
  return lo + (v % range);
}

function randomUUID(): string {
  const g = globalThis.crypto;
  if (typeof g.randomUUID === 'function') return g.randomUUID();
  const b = randomBytes(16);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i += 1) {
    const x = i < a.length ? a[i] : 0;
    const y = i < b.length ? b[i] : 0;
    diff |= x ^ y;
  }
  return diff === 0;
}

const nodeCryptoShim = { randomUUID, randomBytes, randomInt, timingSafeEqual, scryptSync };

export default nodeCryptoShim;
