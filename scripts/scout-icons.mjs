import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { Resvg, initWasm } from '@resvg/resvg-wasm';

const require = createRequire(import.meta.url);
const path = (name) => new URL(`../public/icons/${name}`, import.meta.url);
const svg = readFileSync(path('scout.svg'), 'utf8');
const foreground = svg.replace(/<rect\b[^>]*\/>/, '');
const mono = foreground.replace(/#[0-9a-f]{6}/gi, '#ffffff');
const entries = [
  ['scout-1024.png', svg, 1024],
  ['scout-512.png', svg, 512],
  ['scout-180.png', svg, 180],
  ['scout-foreground.png', foreground, 1024],
  ['scout-monochrome.png', mono, 1024],
];
const stamp = createHash('sha256')
  .update(svg)
  .update(readFileSync(new URL(import.meta.url)))
  .digest('hex');
const marker = path('.scout-icon-stamp');
if (
  !entries.every(([name]) => existsSync(path(name))) ||
  !existsSync(marker) ||
  readFileSync(marker, 'utf8') !== stamp
) {
  const entry = require.resolve('@resvg/resvg-wasm');
  await initWasm(readFileSync(join(dirname(entry), 'index_bg.wasm')));
  for (const [name, source, width] of entries) {
    const renderer = new Resvg(source, { fitTo: { mode: 'width', value: width } });
    writeFileSync(path(name), renderer.render().asPng());
  }
  writeFileSync(marker, stamp);
}
