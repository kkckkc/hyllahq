import { BlockList, isIP } from 'node:net';

const normalize = (address: string) =>
  address.toLowerCase().startsWith('::ffff:') && address.includes('.') ? address.slice(7) : address;

const family = (address: string) => (isIP(address) === 6 ? 'ipv6' : 'ipv4');

/** Builds a list from IP addresses and CIDR ranges. Throws on anything else. */
export const parseProxyList = (entries: string[]) => {
  const list = new BlockList();
  for (const entry of entries) {
    const [address = '', prefix, ...rest] = entry.split('/');
    const validPrefix = prefix === undefined || /^\d+$/.test(prefix);
    if (!isIP(address) || !validPrefix || rest.length > 0) {
      throw new Error(`Not an IP address or CIDR range: ${entry}`);
    }
    if (prefix === undefined) list.addAddress(address, family(address));
    else list.addSubnet(address, Number(prefix), family(address));
  }
  return list;
};

/**
 * The address of the client. X-Forwarded-For is read from the right, and only as far as each hop
 * is a trusted proxy, since anything further left may have been made up by the client.
 */
export const createClientIpResolver = (trustedProxies: string[]) => {
  const trusted = parseProxyList(trustedProxies);

  return (peer: string | undefined, forwardedFor: string | null) => {
    if (!peer) return null;
    let client = normalize(peer);
    const hops = forwardedFor?.split(',').map(hop => normalize(hop.trim())) ?? [];

    while (trusted.check(client, family(client))) {
      const hop = hops.pop();
      if (!hop || !isIP(hop)) break;
      client = hop;
    }
    return client;
  };
};

const loopback = parseProxyList(['127.0.0.0/8', '::1']);
const forwardingHeaders = [
  'x-forwarded-for',
  'forwarded',
  'x-real-ip',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-forwarded-port'
];

/** Configured proxy peers must supply a valid chain. Direct peers may not claim forwarding. */
export const createLoopbackAccessCheck = (trustedProxies: string[]) => {
  const trusted = parseProxyList(trustedProxies);

  return (peer: string | undefined, headers: Headers) => {
    if (!peer || !isIP(peer)) return false;
    if (!trusted.check(peer, family(peer))) {
      return (
        loopback.check(peer, family(peer)) && !forwardingHeaders.some(name => headers.has(name))
      );
    }

    const chain = headers
      .get('x-forwarded-for')
      ?.split(',')
      .map(hop => hop.trim());
    if (!chain) return false;
    const first = chain[0];
    if (!first || chain.some(hop => !isIP(hop))) return false;

    const client = chain.findLast(hop => !trusted.check(hop, family(hop))) ?? first;
    return loopback.check(client, family(client));
  };
};

/** What to count attempts by. An IPv6 client usually controls a whole /64. */
export const ipThrottleKey = (ip: string | null) => {
  if (!ip) return 'unknown';
  if (isIP(ip) !== 6) return ip;

  // The URL parser gives the canonical form, leaving only "::" to expand
  const canonical = new URL(`http://[${ip.split('%')[0]}]`).hostname.slice(1, -1);
  const [head = '', tail] = canonical.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? [] : Array(8 - left.length - right.length).fill('0');
  return `${[...left, ...zeros, ...right].slice(0, 4).join(':')}::/64`;
};
