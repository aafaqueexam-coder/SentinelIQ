import { BlockList, isIP } from "node:net";

/** Addresses that are not on the internet, so nobody outside knows anything about them. */
const notPublic = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
  ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) notPublic.addSubnet(network, prefix, "ipv4");

const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const documentationIpv6 = new BlockList();
documentationIpv6.addSubnet("2001:db8::", 32, "ipv6");

export function isPublicIp(ip: string): boolean {
  if (isIP(ip) === 4) return !notPublic.check(ip, "ipv4");
  return isIP(ip) === 6 && globalIpv6.check(ip, "ipv6") && !documentationIpv6.check(ip, "ipv6");
}
