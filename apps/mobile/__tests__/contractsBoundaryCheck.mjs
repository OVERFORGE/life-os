import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const FORBIDDEN_PATTERNS = [
  /['"]mongoose['"]/,
  /['"]node:/,
  /['"](crypto|fs|path|os|async_hooks)['"]/,
  /['"]@langchain\//,
  /['"]groq-sdk['"]/,
  /['"]@modelcontextprotocol\//,
  /['"](pdf-parse|unpdf|onnxruntime-web|onnxruntime-node)['"]/,
];

function stripTypeOnlyImports(source) {
  return source
    .split('\n')
    .filter((line) => !/^\s*(import|export)\s+type\b/.test(line))
    .join('\n');
}

function collectRelativeImportsAndExports(filePath) {
  const src = stripTypeOnlyImports(fs.readFileSync(filePath, 'utf8'));
  const specs = [];
  const re = /\b(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    specs.push(m[1]);
  }
  return { src, specs };
}

test('MOB-XPL-001: @life-os/execution-kernel/contracts has ZERO forbidden server/Node transitive runtime imports', () => {
  const entry = path.resolve(process.cwd(), 'packages/execution-kernel/src/contracts/index.ts');
  assert.ok(fs.existsSync(entry), 'contracts entry must exist');

  const visited = new Set();
  const queue = [entry];

  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current)) continue;
    visited.add(current);

    const { src, specs } = collectRelativeImportsAndExports(current);
    for (const pattern of FORBIDDEN_PATTERNS) {
      assert.equal(
        pattern.test(src),
        false,
        `Forbidden runtime dependency matching ${pattern} found in ${current}`
      );
    }

    for (const spec of specs) {
      if (spec.startsWith('.')) {
        const resolvedTs = path.resolve(path.dirname(current), `${spec}.ts`);
        const resolvedIdx = path.resolve(path.dirname(current), spec, 'index.ts');
        const nextFile = fs.existsSync(resolvedTs) ? resolvedTs : fs.existsSync(resolvedIdx) ? resolvedIdx : null;
        assert.ok(nextFile, `Unresolved relative contract import "${spec}" from ${current}`);
        queue.push(nextFile);
      } else {
        // Any external package at runtime inside contracts/ would break Hermes isolation
        assert.fail(`Unexpected non-type third-party runtime import "${spec}" inside ${current}`);
      }
    }
  }

  assert.ok(visited.size >= 25, `Expected at least 25 contract/DTO modules scanned, got ${visited.size}`);
});
