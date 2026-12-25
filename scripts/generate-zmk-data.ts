/**
 * Generate src/data/zmk-data.json from a ZMK checkout:
 *   npm run generate -- <path to zmk>
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { type LabelledLayout, parseMatrixTransforms, parsePhysicalLayouts } from '../src/core/layout.ts';

const zmk = process.argv[2];
if (!zmk) throw new Error('Usage: npm run generate -- <path to zmk>');
const app = join(zmk, 'app');
const read = (path: string): string => readFileSync(path, 'utf8');
const walk = (directory: string): string[] =>
  readdirSync(directory, { recursive: true, encoding: 'utf8' }).map((file) => join(directory, file)).toSorted();

// --- Keycodes -------------------------------------------------------------------
const keycodes: { names: string[]; deprecated: string[]; description: string }[] = [];
let description = '';
const owner = new Map<string, (typeof keycodes)[number]>();
for (const line of read(join(app, 'include/dt-bindings/zmk/keys.h')).replace(/\s*\\\n\s*/g, ' ').split('\n')) {
  const comment = /^\/\* (.*) \*\/$/.exec(line);
  if (comment) description = comment[1]!;
  const define = /^#define (\w+) \((.*?)\)\s*(\/\/.*)?$/.exec(line);
  if (!define) continue;
  const [, name, value, rest] = define;
  let entry = owner.get(value!);
  if (!entry) {
    entry = { names: [], deprecated: [], description };
    keycodes.push(entry);
  }
  owner.set(name!, entry);
  (rest?.includes('DEPRECATED') ? entry.deprecated : entry.names).push(name!);
}

// --- Behaviors ------------------------------------------------------------------
const behaviors = walk(join(app, 'dts/behaviors'))
  .filter((file) => file.endsWith('.dtsi'))
  .flatMap((file) => {
    const text = read(file).replace(/\/\*[^]*?\*\/|\/\/.*$/gm, '');
    return [...text.matchAll(/((?:\w+\s*:\s*)+)\w+\s*\{([^{}]*)\}/g)].flatMap(([, labels, body]) => {
      const compatible = /compatible\s*=\s*"(zmk,(?:behavior|macro)[^"]*)"/.exec(body!)?.[1];
      if (!compatible) return [];
      // Defaults that a keymap can change with `&label { ... }`.
      const settings = Object.fromEntries(
        [...body!.matchAll(/^\s*([a-z][\w-]*)\s*(?:=\s*([^;]*))?;/gm)]
          .filter(([, name]) => !['compatible', 'display-name', 'bindings'].includes(name!))
          .map(([, name, value]) => [name!, value?.replace(/\s+/g, ' ').trim() ?? true]),
      );
      const names = labels!.match(/\w+/g)!.filter((label) => label !== 'name');
      return names.map((label) => ({
          label,
          compatible,
          name: /display-name\s*=\s*"([^"]*)"/.exec(body!)?.[1] ?? null,
          cells: Number(/#binding-cells\s*=\s*<(\d+)>/.exec(body!)?.[1] ?? 0),
          sensor: body!.includes('#sensor-binding-cells'),
          settings,
        }));
    });
  });

// --- Layouts --------------------------------------------------------------------
const layouts = new Map<string, { name: string; keys: number[][] }>();
/** Generic labels such as `physical_layout0` are reused by several keyboards. */
const addLayout = (keyboard: string, layout: LabelledLayout): string => {
  const entry = {
    name: layout.name,
    keys: layout.keys.map(({ x, y, w, h, r, rx, ry }) => (r === 0 ? [x, y, w, h] : [x, y, w, h, r, rx, ry])),
  };
  const existing = layouts.get(layout.id);
  const same = !existing || JSON.stringify(existing.keys) === JSON.stringify(entry.keys);
  const id = same ? layout.id : `${keyboard}/${layout.id}`;
  if (id !== layout.id || !existing) layouts.set(id, entry);
  return id;
};

/** The file and everything it includes, in order. */
function collect(file: string, seen = new Set<string>()): string[] {
  if (seen.has(file) || !existsSync(file)) return [];
  seen.add(file);
  const text = read(file);
  const nested = [...text.matchAll(/^\s*#include\s+(?:<(layouts\/[^>]+)>|"([^"]+\.(?:dtsi|overlay))")/gm)].flatMap(
    ([, system, local]) => collect(system ? join(app, 'dts', system) : join(dirname(file), local!), seen),
  );
  return [...nested, text];
}

const keyboards: { id: string; name: string; layouts: string[]; encoders: string[] }[] = [];
const skipped: string[] = [];
for (const file of walk(join(app, 'boards')).filter((path) => path.endsWith('.keymap'))) {
  const id = basename(file, '.keymap');
  const directory = dirname(file);
  if (/tester|native_sim|settings_reset|_[lr]h$/.test(id)) continue;
  const all = readdirSync(directory).filter((name) => /\.(dts|dtsi|overlay)$/.test(name));
  // Directories can hold several keyboards, so prefer files named after this one.
  const own = all.filter((name) => name.startsWith(id));
  const sources = (own.length > 0 ? own : all).toSorted().flatMap((name) => collect(join(directory, name)));
  const text = [...new Set(sources)].join('\n');
  let found = parsePhysicalLayouts(text);
  let chosen = /zmk,physical-layout\s*=\s*&(\w+)/.exec(text)?.[1];
  if (found.length === 0) {
    found = parseMatrixTransforms(text);
    chosen = /zmk,matrix[-_]transform\s*=\s*&(\w+)/.exec(text)?.[1];
  }
  if (found.length === 0) {
    skipped.push(relative(app, file));
    continue;
  }
  const unique = [...new Map(found.map((layout) => [layout.id, layout])).values()];
  unique.sort((a, b) => Number(b.id === chosen) - Number(a.id === chosen));
  const metadata = readdirSync(directory).filter((name) => name.endsWith('.zmk.yml'));
  const yaml = metadata.find((name) => name === `${id}.zmk.yml`) ?? metadata[0];
  keyboards.push({
    id,
    name: (yaml && /^name:\s*["']?(.*?)["']?\s*$/m.exec(read(join(directory, yaml)))?.[1]) || id,
    layouts: unique.map((layout) => addLayout(id, layout)),
    encoders: [
      ...([...text.matchAll(/\bsensors\s*=([^;]*);/g)].map((match) => match[1]!.match(/(?<=&)\w+/g)).findLast(Boolean) ?? []),
    ],
  });
}
const common: string[] = [];
for (const file of walk(join(app, 'dts/layouts/common')).filter((path) => path.endsWith('.dtsi'))) {
  const family = relative(join(app, 'dts/layouts/common'), dirname(file));
  for (const layout of parsePhysicalLayouts(read(file))) {
    common.push(addLayout('common', { ...layout, name: `${family} ${layout.name}` }));
  }
}

const commit = execFileSync('git', ['-C', zmk, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const data = { commit, keycodes, behaviors, layouts: Object.fromEntries(layouts), keyboards, common };
writeFileSync(new URL('../src/data/zmk-data.json', import.meta.url), `${JSON.stringify(data)}\n`);
console.log(
  `ZMK ${commit.slice(0, 7)}: ${keycodes.length} keycodes, ${behaviors.length} behaviors, ${layouts.size} layouts, ${keyboards.length} keyboards`,
);
if (skipped.length > 0) console.log(`No layout found for: ${skipped.join(', ')}`);
