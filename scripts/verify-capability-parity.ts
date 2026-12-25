/**
 * verify-capability-parity.ts
 * Zero-drift CI parity guard for Aven's execution pipeline.
 * Ensures:
 *  1. Every internal adapter registered in DefaultActionAdapters is seeded in CapabilityRegistry.
 *  2. GroundedResponseGenerator.ts contains ZERO duplicate `case "..."` labels inside switch blocks.
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..", "packages", "execution-kernel", "src");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

let failed = false;

// 1. Check DefaultActionAdapters vs CapabilityRegistry
const registrySrc = read("orchestration/capabilities/CapabilityRegistry.ts");
const adaptersSrc = read("orchestration/kernel/DefaultActionAdapters.ts");

const seededCaps = new Set([...registrySrc.matchAll(/seed\(\s*"([^"]+)"/g)].map((m) => m[1]));
const regAdapters = [...new Set([...adaptersSrc.matchAll(/registry\.register\(\s*"([^"]+)"/g)].map((m) => m[1]))];

const missingInRegistry = regAdapters.filter(
  (name) => name !== "external_capability_action" && !seededCaps.has(name)
);

if (missingInRegistry.length > 0) {
  console.error("[PARITY-FAIL] Adapters missing from CapabilityRegistry:", missingInRegistry);
  failed = true;
} else {
  console.log(`[PARITY-OK] All ${regAdapters.length} registered adapters are seeded in CapabilityRegistry.`);
}

// 2. Check GroundedResponseGenerator for duplicate case labels
const groundingSrc = read("orchestration/grounding/GroundedResponseGenerator.ts");
const caseCounts = new Map<string, number>();
for (const m of groundingSrc.matchAll(/case\s+"([^"]+)"\s*:/g)) {
  const key = m[1];
  caseCounts.set(key, (caseCounts.get(key) || 0) + 1);
}
const duplicateCases = [...caseCounts.entries()].filter(([, count]) => count > 1);
if (duplicateCases.length > 0) {
  console.error(
    "[PARITY-FAIL] Duplicate switch case labels in GroundedResponseGenerator.ts:",
    duplicateCases.map(([k, c]) => `${k} (${c}x)`).join(", ")
  );
  failed = true;
} else {
  console.log(`[PARITY-OK] GroundedResponseGenerator has 0 duplicate case labels (${caseCounts.size} unique).`);
}

if (failed) {
  process.exit(1);
}
console.log("SUCCESS: Capability parity audit passed.");
