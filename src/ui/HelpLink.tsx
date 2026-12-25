import type { ReactNode } from 'react';

/** Opens the guide in a new tab, so that nothing in the editor is lost. */
export function HelpLink({ section, children }: { readonly section?: string; readonly children: ReactNode }) {
  return (
    <a href={`./help.html${section === undefined ? '' : `#${section}`}`} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}
