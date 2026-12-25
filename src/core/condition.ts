import { IDENTIFIER, type MacroTable, tokenize } from './defines';

type Value = number | null;

const toValue = (value: boolean | null): Value => (value === null ? null : Number(value));

/**
 * Evaluate an `#if` expression using only what this file defines.
 * Returns null whenever an include or a build flag could change the answer.
 */
export function evaluateCondition(
  expression: string,
  macros: MacroTable,
  position: number,
): boolean | null {
  const tokens = tokenize(expression);
  let index = 0;
  let failed = false;

  const fail = (): Value => {
    failed = true;
    return null;
  };

  function primary(): Value {
    const token = tokens[index++];
    if (token === undefined) return fail();
    if (token === '!') {
      const value = primary();
      return value === null ? null : Number(value === 0);
    }
    if (token === '(') {
      const value = or();
      return tokens[index++] === ')' ? value : fail();
    }
    if (token === 'defined') {
      const parenthesized = tokens[index] === '(';
      if (parenthesized) index++;
      const name = tokens[index++];
      if (name === undefined || !IDENTIFIER.test(name)) return fail();
      if (parenthesized && tokens[index++] !== ')') return fail();
      return toValue(macros.isDefined(name, position));
    }
    if (/^(0x[\da-f]+|0|[1-9]\d*)$/i.test(token)) return Number(token);
    if (IDENTIFIER.test(token) && tokens[index] !== '(') {
      const value = macros.simpleValue(token, position);
      return value !== undefined && /^(0x[\da-f]+|0|[1-9]\d*)$/i.test(value) ? Number(value) : null;
    }
    return fail();
  }

  function comparison(): Value {
    const left = primary();
    const operator = tokens[index];
    if (operator === undefined || !['==', '!=', '<', '>', '<=', '>='].includes(operator)) return left;
    index++;
    const right = primary();
    if (left === null || right === null) return null;
    switch (operator) {
      case '==':
        return Number(left === right);
      case '!=':
        return Number(left !== right);
      case '<':
        return Number(left < right);
      case '>':
        return Number(left > right);
      case '<=':
        return Number(left <= right);
      default:
        return Number(left >= right);
    }
  }

  function and(): Value {
    let value = comparison();
    while (tokens[index] === '&&') {
      index++;
      const right = comparison();
      if (value === 0 || right === 0) value = 0;
      else value = value === null || right === null ? null : 1;
    }
    return value;
  }

  function or(): Value {
    let value = and();
    while (tokens[index] === '||') {
      index++;
      const right = and();
      if ((value !== null && value !== 0) || (right !== null && right !== 0)) value = 1;
      else value = value === null || right === null ? null : 0;
    }
    return value;
  }

  const result = or();
  return failed || index !== tokens.length || result === null ? null : result !== 0;
}
