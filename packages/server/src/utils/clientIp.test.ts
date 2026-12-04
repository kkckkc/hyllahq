import { describe, expect, it } from 'vitest';
import { createClientIpResolver, ipThrottleKey, parseProxyList } from './clientIp';

describe('client IP', () => {
  it('ignores X-Forwarded-For without trusted proxies', () => {
    expect(createClientIpResolver([])('10.0.0.1', '1.2.3.4')).toBe('10.0.0.1');
  });

  it('ignores X-Forwarded-For from an untrusted peer', () => {
    expect(createClientIpResolver(['10.0.0.1'])('9.9.9.9', '1.2.3.4')).toBe('9.9.9.9');
  });

  it('takes the rightmost untrusted address of a chain', () => {
    const resolve = createClientIpResolver(['10.0.0.0/8']);

    expect(resolve('10.0.0.1', '6.6.6.6, 1.2.3.4, 10.0.0.2')).toBe('1.2.3.4');
    expect(resolve('::ffff:10.0.0.1', '1.2.3.4')).toBe('1.2.3.4');
  });

  it('stops at a malformed entry', () => {
    const resolve = createClientIpResolver(['10.0.0.0/8']);

    expect(resolve('10.0.0.1', '1.2.3.4, nonsense, 10.0.0.2')).toBe('10.0.0.2');
    expect(resolve('10.0.0.1', null)).toBe('10.0.0.1');
    expect(resolve(undefined, '1.2.3.4')).toBeNull();
  });

  it.each(['proxy', '10.0.0.0/', '10.0.0.0/33', '10.0.0.0/8/8'])('rejects %s', entry => {
    expect(() => parseProxyList([entry])).toThrow();
  });

  it('counts IPv6 addresses by /64', () => {
    expect(ipThrottleKey('2001:db8::1')).toBe(ipThrottleKey('2001:0DB8:0:0:ffff::2'));
    expect(ipThrottleKey('2001:db8:0:1::1')).not.toBe(ipThrottleKey('2001:db8::1'));
    expect(ipThrottleKey('1.2.3.4')).toBe('1.2.3.4');
    expect(ipThrottleKey(null)).toBe('unknown');
  });
});
