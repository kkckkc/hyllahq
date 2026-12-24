import { describe, expect, it } from 'vitest';
import { parseEnvFile } from './envFile';

describe('parseEnvFile', () => {
  it('reads values, quotes and comments', () => {
    const text = [
      '# a comment',
      '',
      'PLAIN=value',
      'export SPACED = two words  # note',
      'DOUBLE="with # and spaces" # note',
      "SINGLE='a#b'",
      'EMPTY=',
      'ONLY_COMMENT= # note',
      'URL=http://localhost:11434/v1?a=b'
    ];
    const expected = {
      PLAIN: 'value',
      SPACED: 'two words',
      DOUBLE: 'with # and spaces',
      SINGLE: 'a#b',
      EMPTY: '',
      ONLY_COMMENT: '',
      URL: 'http://localhost:11434/v1?a=b'
    };
    expect(parseEnvFile(text.join('\n'))).toEqual(expected);
    expect(parseEnvFile(text.join('\r\n'))).toEqual(expected);
  });

  it.each([
    ['hunter2', 'Line 2: expected KEY=value'],
    ['=hunter2', 'Line 2: expected KEY=value'],
    ['KEY="hunter2', 'Line 2: the quoted value is not closed'],
    ['KEY="hunter2"rest', 'Line 2: the quoted value is not closed'],
    ['KEY=hunter2#rest', 'Line 2: a value that contains # must be quoted'],
    ['KEY=hunter2#rest # note', 'Line 2: a value that contains # must be quoted'],
    ['FIRST=hunter2', 'Line 2: FIRST is set more than once']
  ])('refuses %s without repeating the value', (line, message) => {
    const read = () => parseEnvFile(`FIRST=1\n${line}`);
    expect(read).toThrow(message);
    expect(read).not.toThrow('hunter2');
  });
});
