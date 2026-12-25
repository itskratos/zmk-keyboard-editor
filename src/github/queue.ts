/** One queued change: a message and the whole keymap as it was when it was queued. */
export interface QueueEntry {
  readonly id: string;
  readonly message: string;
  readonly text: string;
}

/** All queued messages as one commit message, which the user can still edit. */
export function combineMessages(entries: readonly Pick<QueueEntry, 'message'>[]): string {
  const messages = entries.map(({ message }) => message.trim()).filter(Boolean);
  if (messages.length <= 1) return messages[0] ?? '';
  return `Update keymap\n\n${messages.map((message) => `- ${message.replace(/\r?\n/g, '\n  ')}`).join('\n')}`;
}

/**
 * Remove an entry. The next one already contains its change, so it takes over the
 * message too. The change of the last entry becomes unqueued again.
 */
export function removeEntry(entries: readonly QueueEntry[], id: string): QueueEntry[] {
  const at = entries.findIndex((entry) => entry.id === id);
  if (at === -1) return [...entries];
  return entries.flatMap((entry, i) => {
    if (i === at) return [];
    return i === at + 1 ? [{ ...entry, message: `${entries[at]!.message}; ${entry.message}` }] : [entry];
  });
}
