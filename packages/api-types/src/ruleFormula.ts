/**
 * The formulas of calculated rules: numbers, `+ - * /`, parentheses, the functions `round`,
 * `floor`, `ceil`, `abs`, `min` and `max`, and `{code}` or `{code:qualifier}` for the value of an
 * attribute. The qualifier is the unit of a measurement or the currency of a price.
 */

export type FormulaInput = { code: string; qualifier?: string };

export type FormulaNode =
  | { kind: 'number'; value: number }
  | ({ kind: 'input' } & FormulaInput)
  | { kind: 'negate'; operand: FormulaNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/'; left: FormulaNode; right: FormulaNode }
  | { kind: 'call'; name: FormulaFunction; args: FormulaNode[] };

const FUNCTIONS = {
  round: { min: 1, max: 2 },
  floor: { min: 1, max: 1 },
  ceil: { min: 1, max: 1 },
  abs: { min: 1, max: 1 },
  min: { min: 1, max: Infinity },
  max: { min: 1, max: Infinity }
} as const;

export type FormulaFunction = keyof typeof FUNCTIONS;

export const formulaFunctions = Object.keys(FUNCTIONS) as FormulaFunction[];

const isFunction = (name: string): name is FormulaFunction => Object.hasOwn(FUNCTIONS, name);

/** A formula that cannot be read; `position` counts characters from 0. */
export class FormulaError extends Error {
  constructor(
    message: string,
    readonly position: number
  ) {
    super(`${message} (at character ${position + 1})`);
  }
}

export const formulaEvaluationCodes = [
  'missing_input',
  'division_by_zero',
  'invalid_result'
] as const;
export type FormulaEvaluationCode = (typeof formulaEvaluationCodes)[number];

/** A formula that cannot be worked out for one record. */
export class FormulaEvaluationError extends Error {
  constructor(
    readonly code: FormulaEvaluationCode,
    message: string
  ) {
    super(message);
  }
}

/** An attribute code, with the plugin's code in front for a plugin's attribute */
const CODE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;
const QUALIFIER = /^[A-Za-z0-9_²³°µ/.-]+$/u;

type Token =
  | { kind: 'number'; value: number; at: number }
  | { kind: 'input'; input: FormulaInput; at: number }
  | { kind: 'name'; name: string; at: number }
  | { kind: 'symbol'; symbol: string; at: number };

const tokenize = (text: string): Token[] => {
  const tokens: Token[] = [];
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (/\s/.test(char)) {
      index++;
    } else if (/[0-9.]/.test(char)) {
      const match = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(index));
      if (!match) throw new FormulaError('Expected a number', index);
      tokens.push({ kind: 'number', value: Number(match[0]), at: index });
      index += match[0].length;
    } else if (char === '{') {
      const end = text.indexOf('}', index + 1);
      if (end === -1) throw new FormulaError('A { is not closed', index);
      const [code = '', qualifier, ...rest] = text
        .slice(index + 1, end)
        .split(':')
        .map(part => part.trim());
      if (
        !CODE.test(code) ||
        rest.length > 0 ||
        (qualifier !== undefined && !QUALIFIER.test(qualifier))
      ) {
        throw new FormulaError(
          'A value must be an attribute code, such as {weight} or {weight:kg}',
          index
        );
      }
      tokens.push({
        kind: 'input',
        input: qualifier === undefined ? { code } : { code, qualifier },
        at: index
      });
      index = end + 1;
    } else if (/[a-z]/i.test(char)) {
      const name = /^[a-z]+/i.exec(text.slice(index))![0];
      tokens.push({ kind: 'name', name: name.toLowerCase(), at: index });
      index += name.length;
    } else if ('+-*/(),'.includes(char)) {
      tokens.push({ kind: 'symbol', symbol: char, at: index });
      index++;
    } else if (char === '}') {
      throw new FormulaError('A } has no {', index);
    } else {
      throw new FormulaError(`'${char}' is not allowed`, index);
    }
  }
  return tokens;
};

export const parseFormula = (text: string): FormulaNode => {
  const tokens = tokenize(text);
  let position = 0;
  const peek = () => tokens[position];
  const where = () => peek()?.at ?? text.length;
  const isSymbol = (symbol: string) => {
    const token = peek();
    return token?.kind === 'symbol' && token.symbol === symbol;
  };
  const expect = (symbol: string) => {
    if (!isSymbol(symbol)) throw new FormulaError(`Expected '${symbol}'`, where());
    position++;
  };

  const expression = (): FormulaNode => {
    let left = term();
    while (isSymbol('+') || isSymbol('-')) {
      const op = (tokens[position++] as { symbol: '+' | '-' }).symbol;
      left = { kind: 'binary', op, left, right: term() };
    }
    return left;
  };
  const term = (): FormulaNode => {
    let left = unary();
    while (isSymbol('*') || isSymbol('/')) {
      const op = (tokens[position++] as { symbol: '*' | '/' }).symbol;
      left = { kind: 'binary', op, left, right: unary() };
    }
    return left;
  };
  const unary = (): FormulaNode => {
    if (isSymbol('-')) {
      position++;
      return { kind: 'negate', operand: unary() };
    }
    if (isSymbol('+')) {
      position++;
      return unary();
    }
    return primary();
  };
  const primary = (): FormulaNode => {
    const token = peek();
    if (!token) throw new FormulaError('The formula ends too early', text.length);
    position++;
    if (token.kind === 'number') return { kind: 'number', value: token.value };
    if (token.kind === 'input') return { kind: 'input', ...token.input };
    if (token.kind === 'name') {
      if (!isFunction(token.name)) {
        throw new FormulaError(
          `'${token.name}' is not a function; use ${formulaFunctions.join(', ')}`,
          token.at
        );
      }
      expect('(');
      const args = [expression()];
      while (isSymbol(',')) {
        position++;
        args.push(expression());
      }
      expect(')');
      const { min, max } = FUNCTIONS[token.name];
      if (args.length < min || args.length > max) {
        throw new FormulaError(`Wrong number of values for ${token.name}`, token.at);
      }
      return { kind: 'call', name: token.name, args };
    }
    if (token.symbol === '(') {
      const inner = expression();
      expect(')');
      return inner;
    }
    throw new FormulaError(`Unexpected '${token.symbol}'`, token.at);
  };

  if (tokens.length === 0) throw new FormulaError('The formula is empty', 0);
  const node = expression();
  if (position < tokens.length) throw new FormulaError('Expected an operator', where());
  return node;
};

const inputKey = ({ code, qualifier }: FormulaInput) =>
  qualifier === undefined ? code : `${code}:${qualifier}`;

/** The values a formula reads, each once. */
export const formulaInputs = (node: FormulaNode): FormulaInput[] => {
  const found = new Map<string, FormulaInput>();
  const visit = (at: FormulaNode) => {
    if (at.kind === 'input') {
      const input =
        at.qualifier === undefined ? { code: at.code } : { code: at.code, qualifier: at.qualifier };
      found.set(inputKey(input), input);
    } else if (at.kind === 'negate') visit(at.operand);
    else if (at.kind === 'binary') {
      visit(at.left);
      visit(at.right);
    } else if (at.kind === 'call') at.args.forEach(visit);
  };
  visit(node);
  return [...found.values()];
};

/** The number rounded to whole `decimals`, avoiding binary noise such as 1.005 rounding down. */
export const roundTo = (value: number, decimals: number) => {
  const shifted = Math.round(Number(`${value}e${decimals}`));
  const result = Number(`${shifted}e${-decimals}`);
  // Exponent notation fails on numbers already in exponent form; fall back to plain arithmetic
  return Number.isFinite(result) ? result : Math.round(value * 10 ** decimals) / 10 ** decimals;
};

/**
 * The value of the formula. `read` gives the number of an input, or undefined when the record has
 * none. Throws FormulaEvaluationError when there is no result.
 */
export const evaluateFormula = (
  node: FormulaNode,
  read: (input: FormulaInput) => number | undefined
): number => {
  const evaluate = (at: FormulaNode): number => {
    switch (at.kind) {
      case 'number':
        return at.value;
      case 'input': {
        const value = read(at);
        if (value === undefined) {
          throw new FormulaEvaluationError('missing_input', `{${inputKey(at)}} has no value`);
        }
        return value;
      }
      case 'negate':
        return -evaluate(at.operand);
      case 'binary': {
        const left = evaluate(at.left);
        const right = evaluate(at.right);
        if (at.op === '+') return left + right;
        if (at.op === '-') return left - right;
        if (at.op === '*') return left * right;
        if (right === 0) throw new FormulaEvaluationError('division_by_zero', 'Division by zero');
        return left / right;
      }
      case 'call': {
        const args = at.args.map(evaluate);
        switch (at.name) {
          case 'round': {
            const decimals = args[1] ?? 0;
            if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) {
              throw new FormulaEvaluationError(
                'invalid_result',
                'round takes a whole number of decimals from 0 to 10'
              );
            }
            return roundTo(args[0]!, decimals);
          }
          case 'floor':
            return Math.floor(args[0]!);
          case 'ceil':
            return Math.ceil(args[0]!);
          case 'abs':
            return Math.abs(args[0]!);
          case 'min':
            return Math.min(...args);
          case 'max':
            return Math.max(...args);
        }
      }
    }
  };
  const result = evaluate(node);
  if (!Number.isFinite(result)) {
    throw new FormulaEvaluationError('invalid_result', 'The result is not a finite number');
  }
  return result;
};
