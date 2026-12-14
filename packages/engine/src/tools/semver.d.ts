declare module 'semver' {
  const semver: {
    valid(version: string | null | undefined): string | null;
    validRange(range: string | null | undefined): string | null;
    satisfies(version: string, range: string, options?: { includePrerelease?: boolean }): boolean;
    minVersion(range: string): { version: string } | null;
    gt(v1: string, v2: string): boolean;
    lt(v1: string, v2: string): boolean;
    gte(v1: string, v2: string): boolean;
    compare(v1: string, v2: string): -1 | 0 | 1;
  };
  export default semver;
}
