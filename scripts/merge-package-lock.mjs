import { isDeepStrictEqual } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export function mergePackageLock(baseText, currentText, incomingText) {
  function merge(base, current, incoming, location = []) {
    if (isDeepStrictEqual(current, base)) return incoming;
    if (isDeepStrictEqual(incoming, base) || isDeepStrictEqual(current, incoming)) return current;
    const object = (value) => value && typeof value === 'object' && !Array.isArray(value);
    if (
      location.join('/') === 'packages/node_modules/cross-spawn' &&
      [base, current, incoming].every(object)
    ) {
      // Keep an existing npm-audit patch when this release updates the same package.
      // Only version/resolved/integrity may differ; other dependency conflicts stop.
      const fixed = (value) =>
        /^7\.\d+\.\d+$/.test(value.version) && value.version.split('.').map(Number)[1] >= 1;
      const rest = ({ version, resolved, integrity, ...value }) => value;
      if (
        fixed(current) &&
        fixed(incoming) &&
        isDeepStrictEqual(rest(base), rest(current)) &&
        isDeepStrictEqual(rest(base), rest(incoming))
      ) {
        const a = current.version.split('.').map(Number),
          b = incoming.version.split('.').map(Number);
        return a[1] > b[1] || (a[1] === b[1] && a[2] > b[2]) ? current : incoming;
      }
    }
    if ([base, current, incoming].every(object)) {
      return Object.fromEntries(
        [...new Set([...Object.keys(base), ...Object.keys(current), ...Object.keys(incoming)])]
          .map((key) => [key, merge(base[key], current[key], incoming[key], [...location, key])])
          .filter(([, value]) => value !== undefined),
      );
    }
    throw Error(`Dependency lock conflict at ${location.join('/')}. Resolve before updating.`);
  }
  return (
    JSON.stringify(
      merge(JSON.parse(baseText), JSON.parse(currentText), JSON.parse(incomingText)),
      null,
      2,
    ) + '\n'
  );
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [current, base, incoming, output] = process.argv.slice(2);
  if (!output) throw Error('Usage: node merge-package-lock.mjs CURRENT BASE INCOMING OUTPUT');
  writeFileSync(
    output,
    mergePackageLock(
      readFileSync(base, 'utf8'),
      readFileSync(current, 'utf8'),
      readFileSync(incoming, 'utf8'),
    ),
  );
}
