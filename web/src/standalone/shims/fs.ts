/**
 * 단독(브라우저) 빌드용 node:fs 최소 셰임.
 * 서버 코드는 DB 디렉터리 생성(mkdirSync)과 업로드 파일 쓰기(writeFileSync)만 하므로
 * 단독 모드에서는 업로드가 DataURL 로 DB 에 저장되어 실제 파일 시스템 접근이 필요 없다.
 */

const uploads = new Map<string, unknown>();

const fsShim = {
  mkdirSync(_path: string, _opts?: unknown): void {
    /* no-op: 가상 파일 시스템 */
  },
  existsSync(_path: string): boolean {
    return false;
  },
  writeFileSync(filePath: string, data: unknown): void {
    const name = String(filePath).split('/').pop() ?? String(filePath);
    uploads.set(name, data);
  },
  readFileSync(_path: string): never {
    throw new Error('[ongi-standalone] 가상 파일 시스템에서는 읽을 수 없습니다.');
  },
  unlinkSync(_path: string): void {
    /* no-op */
  },
  rmSync(_path: string, _opts?: unknown): void {
    /* no-op */
  },
};

export function getStandaloneUpload(name: string): unknown {
  return uploads.get(name);
}

export default fsShim;
