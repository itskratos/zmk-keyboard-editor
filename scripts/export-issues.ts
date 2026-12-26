/**
 * Writes the bd issues to .beads/issues.jsonl, which is public like the rest of the repository.
 * Owners' email addresses are replaced by the private GitHub address that Git commits with.
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const file = '.beads/issues.jsonl';
const isPrivate = (email: string): boolean => email.endsWith('@users.noreply.github.com');
const run = (command: string, ...args: string[]): string => execFileSync(command, args, { encoding: 'utf8' }).trim();

function fail(message: string): never {
  console.error(`${message} Nothing was written.`);
  process.exit(1);
}

const address = run('git', 'config', 'user.email');
if (!isPrivate(address)) fail('Git does not use a private GitHub address (…@users.noreply.github.com) here.');

const issues = run('bd', 'export')
  .split('\n')
  .filter((line) => line !== '')
  .map((line) => JSON.parse(line) as { id: string; owner?: string })
  .toSorted((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
if (issues.length === 0) fail('There are no issues to export.');

const lines = issues.map((issue) => {
  const line = JSON.stringify(issue.owner?.includes('@') ? { ...issue, owner: address } : issue);
  // git@github.com is the user name in SSH addresses of repositories, not a mailbox.
  const emails = (line.match(/[\w.%+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? []).filter((email) => !isPrivate(email) && email !== 'git@github.com');
  if (emails.length > 0) fail(`${issue.id} contains an email address. Remove it from the issue first.`);
  return `${line}\n`;
});
writeFileSync(file, lines.join(''));
console.log(`Wrote ${issues.length} issues to ${file}`);
