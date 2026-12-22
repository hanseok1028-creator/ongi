/** 단독(브라우저) 빌드용 node:path 최소 셰임 (POSIX 스타일) */

function normalize(parts: string[]): string {
  const joined = parts.filter((p) => p !== '').join('/');
  const isAbs = joined.startsWith('/');
  const stack: string[] = [];
  for (const seg of joined.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (stack.length > 0 && stack[stack.length - 1] !== '..') stack.pop();
      else if (!isAbs) stack.push('..');
    } else {
      stack.push(seg);
    }
  }
  const out = `${isAbs ? '/' : ''}${stack.join('/')}`;
  return out || (isAbs ? '/' : '.');
}

const pathShim = {
  sep: '/',
  delimiter: ':',
  join(...parts: string[]): string {
    return normalize(parts);
  },
  resolve(...parts: string[]): string {
    let resolved = '';
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      const p = parts[i];
      if (!p) continue;
      resolved = resolved ? `${p}/${resolved}` : p;
      if (p.startsWith('/')) break;
    }
    if (!resolved.startsWith('/')) resolved = `/${resolved}`;
    return normalize([resolved]);
  },
  dirname(p: string): string {
    const clean = p.replace(/\/+$/, '');
    const idx = clean.lastIndexOf('/');
    if (idx < 0) return '.';
    if (idx === 0) return '/';
    return clean.slice(0, idx);
  },
  basename(p: string, ext?: string): string {
    const clean = p.replace(/\/+$/, '');
    const idx = clean.lastIndexOf('/');
    let base = idx < 0 ? clean : clean.slice(idx + 1);
    if (ext && base.endsWith(ext)) base = base.slice(0, -ext.length);
    return base;
  },
  extname(p: string): string {
    const base = pathShim.basename(p);
    const idx = base.lastIndexOf('.');
    return idx > 0 ? base.slice(idx) : '';
  },
  isAbsolute(p: string): boolean {
    return p.startsWith('/');
  },
};

export default pathShim;
