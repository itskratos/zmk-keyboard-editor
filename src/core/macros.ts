/** Placeholder ZMK defines for values that a macro parameter replaces. */
export const PLACEHOLDER = 'MACRO_PLACEHOLDER';

/** A step of a macro: an action, or a control such as `&macro_press`. */
export interface MacroStep {
  readonly text: string;
  /** `&macro_param_XtoY` controls written before it, which may be meant for a later action. */
  readonly prefix: readonly string[];
}

export interface Macro {
  readonly steps: readonly MacroStep[];
  /** Parameter controls after the last step, which do nothing. */
  readonly tail: readonly string[];
}

const PARAM = /^&macro_param_([12])to([12])$/;
export const isControl = (text: string): boolean => text.startsWith('&macro_');

export function parseMacro(bindings: readonly string[]): Macro {
  const steps: MacroStep[] = [];
  let prefix: string[] = [];
  for (const text of bindings) {
    if (PARAM.test(text)) prefix.push(text);
    else {
      steps.push({ text, prefix });
      prefix = [];
    }
  }
  return { steps, tail: prefix };
}

export const formatMacro = ({ steps, tail }: Macro): string[] => [
  ...steps.flatMap(({ prefix, text }) => [...prefix, text]),
  ...tail,
];

/** Which macro parameter (1 or 2) replaces each value of a step. ZMK keeps them until the next action. */
export function sourcesOf({ steps }: Macro, position: number): readonly [number | null, number | null] {
  const sources: [number | null, number | null] = [null, null];
  if (isControl(steps[position]!.text)) return sources;
  let from = position;
  while (from > 0 && isControl(steps[from - 1]!.text)) from--;
  for (const step of steps.slice(from, position + 1)) {
    for (const control of step.prefix) {
      const [, source, target] = PARAM.exec(control)!;
      sources[Number(target) - 1] = Number(source);
    }
  }
  return sources;
}

const controlsFor = (sources: readonly (number | null)[]): string[] =>
  sources.flatMap((source, i) => (source === null ? [] : [`&macro_param_${source}to${i + 1}`]));

/** Put parameter controls directly before their action, so that steps can move independently. */
export const normalizeMacro = (macro: Macro): Macro => ({
  steps: macro.steps.map(({ text }, i) => ({ text, prefix: controlsFor(sourcesOf(macro, i)) })),
  tail: [],
});

/** Change a step in place. Sources that no longer change are left where they are written. */
export function replaceStep(
  macro: Macro,
  position: number,
  text: string,
  sources: readonly (number | null)[] = sourcesOf(macro, position),
): Macro {
  const before = sourcesOf(macro, position);
  const base = before.every((source, i) => source === (sources[i] ?? null)) ? macro : normalizeMacro(macro);
  return {
    ...base,
    steps: base.steps.map((step, i) =>
      i !== position ? step : { text, prefix: base === macro ? step.prefix : controlsFor(sources) },
    ),
  };
}

export function moveStep(macro: Macro, position: number, by: number): Macro {
  const { steps } = normalizeMacro(macro);
  const step = steps[position]!;
  return { steps: steps.toSpliced(position, 1).toSpliced(position + by, 0, step), tail: [] };
}

export const removeStep = (macro: Macro, position: number): Macro => ({
  steps: normalizeMacro(macro).steps.toSpliced(position, 1),
  tail: [],
});

/** Adding at the end leaves everything before it as it is written. */
export const appendSteps = ({ steps, tail }: Macro, texts: readonly string[]): Macro => ({
  // Controls after the last step would otherwise start to affect the new one.
  steps: [...steps, ...texts.map((text) => ({ text, prefix: [] }))],
  tail: texts.length > 0 ? [] : tail,
});
