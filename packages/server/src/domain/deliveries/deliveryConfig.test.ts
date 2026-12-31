import { describe, expect, it } from 'vitest';
import { DeliveryConfigError, needsSecret, normalizeConfig } from './deliveryConfig';

describe('the folder of a local target', () => {
  it.each([
    [undefined, {}],
    ['', {}],
    ['./', {}],
    ['shop', { path: 'shop' }],
    ['shop//./files/', { path: 'shop/files' }],
    ['..shop/a..b', { path: '..shop/a..b' }],
    ['shop/targets', { path: 'shop/targets' }]
  ])('takes %j', (path, expected) => {
    expect(normalizeConfig('local', { path, host: 'left.example' })).toEqual(expected);
  });

  it.each([
    '/etc',
    '..',
    '../shop',
    'shop/../../etc',
    'shop/ .. /etc',
    'C:/files',
    'shop\\..\\etc',
    'shop\0',
    'targets',
    './Targets/default/web'
  ])('refuses %j', path => {
    expect(() => normalizeConfig('local', { path })).toThrow(DeliveryConfigError);
  });

  it('needs no credential', () => {
    expect(needsSecret('local')).toBe(false);
    expect(needsSecret('sftp')).toBe(true);
  });
});
