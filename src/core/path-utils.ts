export function toPortablePath(value: string): string {
  return value.replace(/\\/g, "/");
}

export function normalizeComparablePath(value: string): string {
  const portable = toPortablePath(value).replace(/\/+/g, "/").trim();
  const withoutTrailingSlash =
    portable.length > 1 && !/^[a-zA-Z]:\/$/.test(portable)
      ? portable.replace(/\/+$/, "")
      : portable;

  return withoutTrailingSlash.toLowerCase();
}

export function isPathInsideRoot(candidate: string, root: string): boolean {
  const normalizedCandidate = normalizeComparablePath(candidate);
  const normalizedRoot = normalizeComparablePath(root);

  return (
    normalizedCandidate === normalizedRoot ||
    normalizedCandidate.startsWith(`${normalizedRoot}/`)
  );
}
