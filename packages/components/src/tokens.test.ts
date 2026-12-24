import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

type Rgb = [number, number, number];

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

/** The colour tokens in the block that starts with the selector, as linear sRGB. */
const colorsOf = (selector: string) => {
  const start = css.indexOf(`${selector} {`);
  const block = css.slice(start, css.indexOf('}', start));
  const colors = new Map<string, Rgb>();
  for (const match of block.matchAll(/--color-([\w-]+): oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/g)) {
    const [, name, lightness, chroma, hue] = match;
    colors.set(name!, linearRgb(Number(lightness), Number(chroma), Number(hue)));
  }
  return (name: string) => {
    const color = colors.get(name);
    if (!color) throw new Error(`No --color-${name} in ${selector}`);
    return color;
  };
};

const linearRgb = (lightness: number, chroma: number, hue: number): Rgb => {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)
  ];
};

const encode = (value: number) =>
  value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055;
const decode = (value: number) =>
  value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;

/** What a browser shows for a translucent colour on an opaque one. */
const tinted = (tint: Rgb, share: number, background: Rgb): Rgb => {
  const mix = (index: 0 | 1 | 2) =>
    decode(share * encode(tint[index]) + (1 - share) * encode(background[index]));
  return [mix(0), mix(1), mix(2)];
};

const luminance = ([red, green, blue]: Rgb) => 0.2126 * red + 0.7152 * green + 0.0722 * blue;

const contrast = (one: Rgb, other: Rgb) => {
  const [first, second] = [luminance(one), luminance(other)];
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
};

describe.each([
  ['light', ':root'],
  ['dark', '[data-theme="dark"]']
])('danger colours in the %s theme', (_theme, selector) => {
  const color = colorsOf(selector);

  it.each(['background', 'surface', 'background-2', 'background-3', 'control'])(
    'has readable danger text on %s, also when it is tinted',
    name => {
      const text = color('danger-text');
      const background = color(name);
      const tint = tinted(color('danger-solid'), 0.18, background);
      expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(text, tint)).toBeGreaterThanOrEqual(4.5);
    }
  );

  it('has a readable foreground on the danger background', () => {
    expect(contrast(color('danger-fg'), color('danger-bg'))).toBeGreaterThanOrEqual(4.5);
  });
});
