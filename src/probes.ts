/** Files and tools that scanners ask for by name, and that no site behind the router serves. */
const PROBE_SEGMENT_PATTERNS = [
  /^\.env(?:[.-].*)?$/i,
  /^\.git(?:$|[./-])/i,
  /^\.ht(?:access|passwd)$/i,
  /^wp-/i,
  /^xmlrpc(?:\.php)?$/i,
  /\.php$/i,
  /^(?:adminer|phpmyadmin|pma)$/i,
  /^(?:cgi-bin|server-status)$/i,
];

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Whether any segment of the path is one a scanner looks for, however it is encoded. */
export function isProbePath(pathname: string): boolean {
  return pathname
    .split("/")
    .filter(Boolean)
    .map(decodeSegment)
    .some((segment) => PROBE_SEGMENT_PATTERNS.some((pattern) => pattern.test(segment)));
}
