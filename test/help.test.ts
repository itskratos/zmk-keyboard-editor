import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const help = read('help.html');
const ui = readdirSync(new URL('../src/ui', import.meta.url)).map((file) => read(`src/ui/${file}`)).join('\n');

test('the guide only names things that are in the editor', () => {
  const names = [...new Set([...help.matchAll(/<b>([^<]+)<\/b>/g)].map((match) => match[1]!))];
  expect(names.length).toBeGreaterThan(15);
  expect(names.filter((name) => !ui.includes(name))).toEqual([]);
});

test('links to sections of the guide work', () => {
  const ids = new Set([...help.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]!));
  const targets = [...help.matchAll(/href="#([^"]+)"/g), ...ui.matchAll(/<HelpLink section="([^"]+)"/g)].map((match) => match[1]!);
  expect(targets.length).toBeGreaterThan(ids.size);
  expect(targets.filter((target) => !ids.has(target))).toEqual([]);
});

test('the guide and the editor link to the same repository', () => {
  const repository = /REPOSITORY = '([^']+)'/.exec(ui)![1]!;
  const links = [...help.matchAll(/href="(https:\/\/github\.com\/[^"]+)"/g)].map((match) => match[1]!);
  expect(links).toEqual([repository, `${repository}/issues`]);
});
