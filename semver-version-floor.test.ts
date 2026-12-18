import * as fs from 'fs';
import * as path from 'path';

const PACKAGE_LOCK_JSON_PATH = path.join(__dirname, 'package-lock.json');

type PackageLockJson = {
  packages: Record<string, { version?: string }>;
};

const readPackageLockJson = (): PackageLockJson =>
  JSON.parse(
    fs.readFileSync(PACKAGE_LOCK_JSON_PATH, 'utf8'),
  ) as PackageLockJson;

const isVersionAtLeast = (actual: string, minimum: string): boolean => {
  const toParts = (version: string): number[] =>
    version
      .split('-')[0]
      .split('.')
      .map((part) => parseInt(part, 10));

  const actualParts = toParts(actual);
  const minimumParts = toParts(minimum);
  const length = Math.max(actualParts.length, minimumParts.length);

  for (let index = 0; index < length; index += 1) {
    const actualPart = actualParts[index] ?? 0;
    const minimumPart = minimumParts[index] ?? 0;
    if (actualPart > minimumPart) {
      return true;
    }
    if (actualPart < minimumPart) {
      return false;
    }
  }
  return true;
};

describe('semver version floors', () => {
  it('keeps every installed semver entry at or above its major-line floor', () => {
    const packageLockJson = readPackageLockJson();
    const minimumVersionsByMajor: Record<number, string> = {
      5: '5.7.3',
      6: '6.3.2',
      7: '7.8.6',
    };
    const entries = Object.entries(packageLockJson.packages).filter(
      ([key]) =>
        key === 'node_modules/semver' || key.endsWith('/node_modules/semver'),
    );

    expect(entries.length).toBeGreaterThan(0);

    const violations = entries.flatMap(([key, value]) => {
      if (value.version === undefined) {
        return [`${key} has no version field in package-lock.json`];
      }

      const major = parseInt(value.version.split('.')[0], 10);
      const minimumVersion = minimumVersionsByMajor[major];
      if (
        minimumVersion === undefined ||
        !isVersionAtLeast(value.version, minimumVersion)
      ) {
        return [
          `${key} has ${value.version}; expected at least ${minimumVersion ?? 'a supported major-line floor'}`,
        ];
      }
      return [];
    });

    expect(violations).toEqual([]);
  });
});
