const SYMBOLS: Readonly<Record<string, string>> = {
  ' ': 'SPACE', '\n': 'RET', '\t': 'TAB',
  '!': 'EXCL', '@': 'AT', '#': 'HASH', $: 'DLLR', '%': 'PRCNT', '^': 'CARET', '&': 'AMPS', '*': 'STAR',
  '(': 'LPAR', ')': 'RPAR', '-': 'MINUS', _: 'UNDER', '=': 'EQUAL', '+': 'PLUS', '[': 'LBKT', ']': 'RBKT',
  '{': 'LBRC', '}': 'RBRC', '\\': 'BSLH', '|': 'PIPE', ';': 'SEMI', ':': 'COLON', "'": 'SQT', '"': 'DQT',
  '`': 'GRAVE', '~': 'TILDE', ',': 'COMMA', '<': 'LT', '.': 'DOT', '>': 'GT', '/': 'FSLH', '?': 'QMARK',
};

/** Key presses that type a text on a US layout, and the characters that have none. */
export function textToKeys(text: string): { readonly bindings: string[]; readonly unknown: string[] } {
  const bindings: string[] = [];
  const unknown = new Set<string>();
  for (const char of text.replace(/\r\n?/g, '\n')) {
    const code = /[a-z]/.test(char)
      ? char.toUpperCase()
      : /[A-Z]/.test(char)
        ? `LS(${char})`
        : /[0-9]/.test(char)
          ? `N${char}`
          : SYMBOLS[char];
    if (code === undefined) unknown.add(char);
    else bindings.push(`&kp ${code}`);
  }
  return { bindings, unknown: [...unknown] };
}
