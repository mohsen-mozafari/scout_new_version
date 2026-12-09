import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Checks the stylesheet the way the build compiles it. uniwind (metro.config.cjs) runs
// Tailwind over cssEntryFile, then parses Tailwind's output with lightningcss on web and
// native, and either one throwing fails the bundle. Both are loaded from uniwind itself, so
// the check runs the versions the build runs:
//   [tailwind]  Tailwind rejected the stylesheet (unknown @apply utility, unresolved @import,
//               unbalanced braces).
//   [build]     lightningcss rejected Tailwind's output.
//   [parse]     where lightningcss stops reading a project stylesheet on its own. Printed only
//               beside a failure above, to give it a line: a parser run without Tailwind
//               rejects CSS the build accepts, so it never fails the check by itself.
const entry = 'global.css'; // metro.config.cjs cssEntryFile

let compile, Scanner, transform;
try {
  const fromUniwind = createRequire(createRequire(import.meta.url).resolve('uniwind'));
  ({ compile } = fromUniwind('@tailwindcss/node'));
  ({ Scanner } = fromUniwind('@tailwindcss/oxide'));
  ({ transform } = fromUniwind('lightningcss'));
} catch (e) {
  console.log(`Skipped: could not load uniwind's stylesheet build (${e.message.split('\n')[0]}).`);
  process.exit(0);
}

const root = process.cwd();
const stylesheets = new Set([path.resolve(entry)]);
const failures = [];

let css;
try {
  const compiler = await compile(readFileSync(entry, 'utf8'), {
    base: root,
    onDependency: (file) => stylesheets.add(file),
  });
  const scanner = new Scanner({
    sources: [...compiler.sources, { negated: false, pattern: '**/*', base: root }],
  });
  css = compiler.build(scanner.scan());
} catch (e) {
  failures.push(`${entry}  [tailwind]  ${e.message}`);
}
if (css !== undefined) {
  try {
    transform({ code: Buffer.from(css), filename: entry });
  } catch (e) {
    failures.push(`${entry}  [build]  ${e.message} (in Tailwind's output)`);
  }
}

if (failures.length > 0) {
  for (const file of stylesheets) {
    if (file.split(path.sep).includes('node_modules')) continue;
    const name = path.relative(root, file);
    try {
      transform({ code: readFileSync(file), filename: name });
    } catch (e) {
      failures.push(`${name}:${e.loc?.line ?? '?'}:${e.loc?.column ?? '?'}  [parse]  ${e.message}`);
    }
  }
  console.error(failures.join('\n'));
}

process.exit(failures.length > 0 ? 1 : 0);
