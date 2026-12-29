import { describe, expect, it } from 'vitest';
import { inOrderOfReading } from './nightlyRulesJob';

const at = (attributeId: string) => ({ attributeId, locale: '', channel: '', catalog: '' });
const unit = (code: string, target: string, ...inputs: string[]) => ({
  code,
  target: at(target),
  inputs: inputs.map(at)
});

describe('inOrderOfReading', () => {
  it('puts a rule after those it reads, also through a rule that is not among them', () => {
    const units = [unit('z', 'b', 'a'), unit('between', 'c', 'b'), unit('a', 'd', 'c')];
    expect(inOrderOfReading(['a', 'z'], units)).toEqual(['z', 'a']);
  });

  it('goes by all actions of a rule', () => {
    const units = [unit('a', 'x', 'w'), unit('b', 'y', 'v'), unit('a', 'z', 'y')];
    expect(inOrderOfReading(['a', 'b'], units)).toEqual(['b', 'a']);
  });

  it('keeps rules that read each other, and those that cannot be applied', () => {
    const units = [
      unit('a', 'x', 'w'),
      unit('b', 'y', 'v'),
      unit('a', 'z', 'y'),
      unit('b', 'u', 'x')
    ];
    expect(inOrderOfReading(['a', 'b', 'gone'], units)).toEqual(['gone', 'a', 'b']);
  });
});
