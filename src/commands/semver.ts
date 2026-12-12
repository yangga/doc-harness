const NUMERIC_ID_PATTERN = /^(?:0|[1-9]\d*)$/;
const ALPHANUMERIC_ID_PATTERN = /^\d*[A-Za-z-][0-9A-Za-z-]*$/;
const BUILD_PATTERN = /^[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*$/;
const DEV_VERSION = '0.0.0-dev';

export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly (number | string)[];
}

function parseNumericIdentifier(part: string): number | null {
  if (!NUMERIC_ID_PATTERN.test(part)) return null;
  const num = Number(part);
  return Number.isSafeInteger(num) ? num : null;
}

export function parseSemver(raw: string): ParsedSemver | null {
  const plusIndex = raw.indexOf('+');
  let mainAndPre = raw;
  if (plusIndex !== -1) {
    const build = raw.slice(plusIndex + 1);
    if (!BUILD_PATTERN.test(build)) return null;
    mainAndPre = raw.slice(0, plusIndex);
  }

  const dashIndex = mainAndPre.indexOf('-');
  const corePart = dashIndex === -1 ? mainAndPre : mainAndPre.slice(0, dashIndex);
  const prePart = dashIndex === -1 ? undefined : mainAndPre.slice(dashIndex + 1);

  const dot1 = corePart.indexOf('.');
  if (dot1 === -1) return null;
  const dot2 = corePart.indexOf('.', dot1 + 1);
  if (dot2 === -1) return null;
  if (corePart.includes('.', dot2 + 1)) return null;

  const major = parseNumericIdentifier(corePart.slice(0, dot1));
  const minor = parseNumericIdentifier(corePart.slice(dot1 + 1, dot2));
  const patch = parseNumericIdentifier(corePart.slice(dot2 + 1));
  if (major === null || minor === null || patch === null) return null;

  const prerelease: (number | string)[] = [];
  if (prePart !== undefined) {
    for (const part of prePart.split('.')) {
      if (NUMERIC_ID_PATTERN.test(part)) {
        const num = Number(part);
        if (!Number.isSafeInteger(num)) return null;
        prerelease.push(num);
      } else if (ALPHANUMERIC_ID_PATTERN.test(part)) {
        prerelease.push(part);
      } else {
        return null;
      }
    }
  }

  return { major, minor, patch, prerelease };
}

function compareNumbers(a: number, b: number): -1 | 0 | 1 {
  return a < b ? -1 : a > b ? 1 : 0;
}

function comparePrereleaseId(a: number | string, b: number | string): -1 | 0 | 1 {
  if (typeof a === 'number' && typeof b === 'number') {
    return compareNumbers(a, b);
  }
  if (typeof a === 'number') return -1;
  if (typeof b === 'number') return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Returns -1 | 0 | 1 when both are comparable SemVer 2.0.0 (excluding '0.0.0-dev'), else null. */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  if (a === DEV_VERSION || b === DEV_VERSION) return null;
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa === null || pb === null) return null;

  const majorCmp = compareNumbers(pa.major, pb.major);
  if (majorCmp !== 0) return majorCmp;
  const minorCmp = compareNumbers(pa.minor, pb.minor);
  if (minorCmp !== 0) return minorCmp;
  const patchCmp = compareNumbers(pa.patch, pb.patch);
  if (patchCmp !== 0) return patchCmp;

  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;

  const maxLen = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < maxLen; i += 1) {
    const idA = pa.prerelease[i];
    const idB = pb.prerelease[i];
    if (idA === undefined) return -1;
    if (idB === undefined) return 1;
    const idCmp = comparePrereleaseId(idA, idB);
    if (idCmp !== 0) return idCmp;
  }

  return 0;
}
