const REPOSITORY = 'https://github.com/itskratos/zmk-keyboard-editor';

/** These open in a new tab, so nobody loses their edits. */
export function SourceLink() {
  return (
    <a href={REPOSITORY} target="_blank" rel="noreferrer">
      Source on GitHub
    </a>
  );
}

export function IssueLink() {
  return (
    <a href={`${REPOSITORY}/issues`} target="_blank" rel="noreferrer">
      Report an issue
    </a>
  );
}
