/** 단독(브라우저) 빌드용 node:url 최소 셰임 */
export function fileURLToPath(input: string | URL): string {
  if (input instanceof URL) return decodeURIComponent(input.pathname);
  try {
    return decodeURIComponent(new URL(input).pathname);
  } catch {
    return String(input);
  }
}

export default { fileURLToPath };
