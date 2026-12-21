import { describe, expect, it } from 'vitest';
import {
  evaluateFormula,
  FormulaError,
  FormulaEvaluationError,
  formulaInputs,
  parseFormula,
  roundTo
} from './ruleFormula';

const run = (formula: string, values: Record<string, number> = {}) =>
  evaluateFormula(parseFormula(formula), ({ code, qualifier }) =>
    qualifier === undefined ? values[code] : values[`${code}:${qualifier}`]
  );

const evaluationCode = (formula: string, values: Record<string, number> = {}) => {
  try {
    run(formula, values);
  } catch (error) {
    if (error instanceof FormulaEvaluationError) return error.code;
    throw error;
  }
  return null;
};

describe('parseFormula and evaluateFormula', () => {
  it('follows precedence and parentheses', () => {
    expect(run('1 + 2 * 3')).toBe(7);
    expect(run('(1 + 2) * 3')).toBe(9);
    expect(run('10 - 4 - 3')).toBe(3);
    expect(run('8 / 4 / 2')).toBe(1);
    expect(run('-2 * -3')).toBe(6);
    expect(run('2.5e2 + .5')).toBe(250.5);
  });

  it('reads values, with a qualifier', () => {
    expect(run('{cost:EUR} * 1.25', { 'cost:EUR': 8 })).toBe(10);
    expect(run('{width} * {height}', { width: 2, height: 3 })).toBe(6);
  });

  it('has functions', () => {
    expect(run('round(1.005, 2)')).toBe(1.01);
    expect(run('round(2.5)')).toBe(3);
    expect(run('floor(2.7) + ceil(2.1) + abs(-1)')).toBe(6);
    expect(run('min(3, 1, 2) + max(3, 1, 2)')).toBe(4);
    expect(run('ROUND(2.4)')).toBe(2);
  });

  it('reports what cannot be worked out', () => {
    expect(evaluationCode('{cost} * 2')).toBe('missing_input');
    expect(evaluationCode('1 / ({a} - 1)', { a: 1 })).toBe('division_by_zero');
    expect(evaluationCode('round(1, 0.5)')).toBe('invalid_result');
    expect(evaluationCode('1e308 * 10')).toBe('invalid_result');
  });

  it('names the missing input', () => {
    expect(() => run('{cost:EUR}')).toThrow('{cost:EUR} has no value');
  });

  it.each([
    ['', 'empty'],
    ['1 +', 'ends too early'],
    ['(1 + 2', "Expected ')'"],
    ['1 2', 'Expected an operator'],
    ['{Cost}', 'attribute code'],
    ['{cost', 'not closed'],
    ['sqrt(4)', 'not a function'],
    ['floor(1, 2)', 'Wrong number'],
    ['2 ^ 3', "'^' is not allowed"]
  ])('refuses %j', (formula, message) => {
    expect(() => parseFormula(formula)).toThrow(FormulaError);
    expect(() => parseFormula(formula)).toThrow(message);
  });

  it('gives the position of a problem', () => {
    try {
      parseFormula('1 + * 2');
    } catch (error) {
      expect((error as FormulaError).position).toBe(4);
    }
  });
});

describe('formulaInputs', () => {
  it('lists each input once', () => {
    expect(formulaInputs(parseFormula('{a} + {a} * {b:kg} + round({a:g})'))).toEqual([
      { code: 'a' },
      { code: 'b', qualifier: 'kg' },
      { code: 'a', qualifier: 'g' }
    ]);
  });
});

describe('roundTo', () => {
  it('rounds without binary noise', () => {
    expect(roundTo(0.1 + 0.2, 2)).toBe(0.3);
    expect(roundTo(1.005, 2)).toBe(1.01);
    expect(roundTo(1e-7, 2)).toBe(0);
  });
});
