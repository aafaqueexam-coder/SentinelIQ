import type { CheckFramework } from "@workspace/db";

/** Attack techniques are not requirements. */
const NOT_COMPLIANCE = /^mitre/;
const NAMES: [RegExp, string][] = [
  [/^cis$/, "CIS Benchmarks"], [/^cis_csc/, "CIS Controls"], [/^cmmc/, "CMMC"], [/^gdpr/, "GDPR"], [/^hipaa/, "HIPAA"], [/^iso_27001/, "ISO 27001"],
  [/^nist_800-53/, "NIST SP 800-53"], [/^nist_800-171/, "NIST SP 800-171"], [/^pci_dss/, "PCI DSS"], [/^soc_2/, "SOC 2"],
];

/** Wazuh policies write the same framework in several ways, such as pci_dss_v4.0 and pci_dss_4.0. */
function normalize(key: string): string {
  const name = key.trim().toLowerCase().replace(/_v(?=\d)/, "_").replace(/^nist_sp_/, "nist_");
  // SOC 2 consists of the Trust Services Criteria
  return name === "tsc" ? "soc_2" : name;
}

/** A readable name, such as "PCI DSS 4.0". */
export function getFrameworkName(framework: string): string {
  const [pattern, name] = NAMES.find(([regex]) => regex.test(framework)) ?? [];
  if (!pattern || !name) return framework.replaceAll("_", " ").toUpperCase();
  const version = framework.replace(pattern, "").replace(/^[_-]/, "").toUpperCase();
  if (!version) return name;
  return framework.startsWith("iso_27001") ? `${name}:${version}` : `${name} ${version}`;
}

/** Reads the list of { key, value } that Wazuh sends. A value can hold several requirements. */
export function readFrameworks(compliance: unknown): CheckFramework[] {
  const found = new Map<string, Set<string>>();
  for (const { key, value } of Array.isArray(compliance) ? compliance : []) {
    if (typeof key !== "string" || !key.trim()) continue;
    const framework = normalize(key);
    if (NOT_COMPLIANCE.test(framework)) continue;
    const requirements = found.get(framework) ?? new Set<string>();
    for (const requirement of String(value ?? "").split(",")) if (requirement.trim()) requirements.add(requirement.trim());
    found.set(framework, requirements);
  }
  return [...found].map(([framework, requirements]) => ({ framework, requirements: [...requirements] }));
}
