/**
 * 단독(브라우저) 빌드용 최소 Buffer 셰임.
 * 서버 코드(server/src/routes/api.ts)는 업로드 매직 바이트 검증과 상수 시간 비교에만 Buffer 를 쓴다.
 * 지원: Buffer.from(string | number[] | ArrayBufferView, encoding?), subarray, equals, toString('hex' | 'base64' | 'ascii' | 'utf8')
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

function decodeBase64(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function encodeBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

export class Buf extends Uint8Array {
  toString(encoding: string = 'utf8'): string {
    if (encoding === 'hex') {
      let s = '';
      for (let i = 0; i < this.length; i += 1) s += this[i].toString(16).padStart(2, '0');
      return s;
    }
    if (encoding === 'base64') return encodeBase64(this);
    if (encoding === 'ascii' || encoding === 'latin1' || encoding === 'binary') {
      let s = '';
      for (let i = 0; i < this.length; i += 1) s += String.fromCharCode(this[i]);
      return s;
    }
    return decoder.decode(this);
  }

  equals(other: Uint8Array): boolean {
    if (this.length !== other.length) return false;
    for (let i = 0; i < this.length; i += 1) if (this[i] !== other[i]) return false;
    return true;
  }

  subarray(start?: number, end?: number): Buf {
    return super.subarray(start, end) as Buf;
  }
}

function fromImpl(
  value: string | ArrayLike<number> | ArrayBufferLike | ArrayBufferView,
  encoding = 'utf8',
): Buf {
  if (typeof value === 'string') {
    let bytes: Uint8Array;
    if (encoding === 'base64') bytes = decodeBase64(value);
    else if (encoding === 'hex') {
      const len = Math.floor(value.length / 2);
      bytes = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
    } else bytes = encoder.encode(value);
    const out = new Buf(bytes.length);
    out.set(bytes);
    return out;
  }
  if (value instanceof ArrayBuffer) return new Buf(value);
  if (ArrayBuffer.isView(value)) {
    const view = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    const out = new Buf(view.length);
    out.set(view);
    return out;
  }
  return new Buf(value as ArrayLike<number>);
}

/** 전역 Buffer 로 설치하기 위한 최소 생성자 (Buffer.from 만 사용) */
export const BufferShim: { from: typeof fromImpl } = { from: fromImpl };
