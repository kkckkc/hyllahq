import { describe, expect, it } from 'vitest';
import { cleanFileName, contentDisposition, fileNameFromDisposition } from './assetFileNames';

describe('fileNameFromDisposition', () => {
  it.each([
    ['attachment; filename="moss front.jpg"', 'moss front.jpg'],
    ['attachment; filename=plain.pdf', 'plain.pdf'],
    [`attachment; filename="x.jpg"; filename*=UTF-8''fj%C3%A4llvind.jpg`, 'fjällvind.jpg'],
    ['attachment; filename="a \\"quoted\\" name.png"', 'a "quoted" name.png'],
    ['attachment; filename="../../etc/passwd"', 'passwd'],
    ['attachment; filename="C:\\\\photos\\\\front.jpg"', 'front.jpg'],
    [`attachment; filename*=UTF-8''%E0%A4%A; filename="fallback.jpg"`, 'fallback.jpg'],
    ['attachment', null],
    ['attachment; filename=""', null]
  ])('reads %s', (header, name) => {
    expect(fileNameFromDisposition(header)).toBe(name);
  });

  it('gives null without a header', () => {
    expect(fileNameFromDisposition(null)).toBeNull();
  });
});

describe('cleanFileName', () => {
  it('removes control characters and cuts long names', () => {
    expect(cleanFileName('a\u0000b\nc.jpg')).toBe('abc.jpg');
    expect(cleanFileName(`${'x'.repeat(300)}.jpg`)).toHaveLength(255);
  });
});

describe('contentDisposition', () => {
  it('gives an ASCII fallback and the UTF-8 name', () => {
    expect(contentDisposition('attachment', 'fjällvind "1".jpg')).toBe(
      `attachment; filename="fj_llvind _1_.jpg"; filename*=UTF-8''fj%C3%A4llvind%20%221%22.jpg`
    );
  });
});
