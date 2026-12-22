/** 단독(브라우저) 빌드용 dotenv 셰임 — 브라우저에는 .env 파일이 없다. */
const dotenvShim = {
  config(_opts?: unknown): { parsed: Record<string, string> } {
    return { parsed: {} };
  },
};

export default dotenvShim;
