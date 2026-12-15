import { isIPv6 } from 'node:net';

/**
 * Identifiant réseau d'un client : l'IPv4 complète, ou le préfixe /64 en IPv6
 * (un même client dispose en général de tout ce préfixe).
 */
export function clientNetwork(ip: string | undefined): string {
  const address = (ip ?? '').split('%')[0].toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) {
    return mapped[1];
  }
  if (!isIPv6(address)) {
    return address || 'unknown';
  }
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  // Une IPv4 finale (« ::1.2.3.4 ») occupe deux groupes.
  const rightLength = right.length + (tail?.includes('.') ? 1 : 0);
  const groups =
    tail === undefined
      ? left
      : [...left, ...Array<string>(Math.max(0, 8 - left.length - rightLength)).fill('0'), ...right];
  return `${groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':')}::/64`;
}
