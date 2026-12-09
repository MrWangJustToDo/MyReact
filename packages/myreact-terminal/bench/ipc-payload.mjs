/**
 * Benchmark: IPC payload cost of shipping the region tree every frame.
 *
 * Optimization under test (packages/myreact-terminal/src/terminal-buffer.ts):
 *   before: this.sendEdits(tree, updates, cursorPosition)
 *   after:  this.sendEdits(treeChanged ? tree : undefined, updates, cursorPosition)
 *
 * The `edits` message is delivered to the render worker through
 * `child_process` IPC. Node's default IPC serialization is JSON, so the wire
 * cost is `JSON.stringify(message)`. The payload shape mirrors
 * `sendEdits` (terminal-buffer.ts:606-621):
 *
 *   { type: "edits", tree, updates, cursorPosition }
 *
 * `tree` is a `RegionNode` ({ id, children }) as defined in output.ts:286-288.
 * `updates` is a `RegionUpdate[]` whose line data is a binary `Uint8Array`
 * produced by the Serializer.
 *
 * Run: node packages/myreact-terminal/bench/ipc-payload.mjs
 */
import { performance } from "node:perf_hooks";
import { Buffer } from "node:buffer";
import v8 from "node:v8";

const ITERATIONS = 4000;

// ~92 bytes per node: {"id":123,"children":[]}
function buildTree(nodeCount) {
  const root = { id: 0, children: [] };
  let id = 1;
  let frontier = [root];

  while (id < nodeCount) {
    const next = [];
    for (const parent of frontier) {
      for (let c = 0; c < 4 && id < nodeCount; c++) {
        const child = { id: id++, children: [] };
        parent.children.push(child);
        next.push(child);
      }
    }

    if (next.length === 0) break;
    frontier = next;
  }

  return root;
}

// One region with `lineCount` changed lines, serialized as a single Uint8Array
// chunk. `bytesPerLine` approximates a styled line's binary serialized size.
function buildUpdates(regionId, lineCount, bytesPerLine) {
  const data = new Uint8Array(lineCount * bytesPerLine);
  for (let i = 0; i < data.length; i++) data[i] = i & 0xff;

  return [
    {
      id: regionId,
      linesOffsetY: 0,
      lines: { updates: [{ start: 12, end: 12 + lineCount, data }], totalLength: 40 },
    },
  ];
}

function measure(fn) {
  for (let i = 0; i < 200; i++) fn();

  const start = performance.now();
  let bytes = 0;
  for (let i = 0; i < ITERATIONS; i++) bytes += fn();
  const elapsed = performance.now() - start;

  return { bytes: bytes / ITERATIONS, us: (elapsed * 1000) / ITERATIONS };
}

const jsonBytes = (payload) => Buffer.byteLength(JSON.stringify(payload));
const v8Bytes = (payload) => v8.serialize(payload).length;

const fmtBytes = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(2)} MB` : n >= 1024 ? `${(n / 1024).toFixed(2)} KB` : `${n.toFixed(0)} B`);
const fmtUs = (n) => `${n.toFixed(1)} µs`;

const scenarios = [
  { name: "1 changed line (streaming token)", lineCount: 1, bytesPerLine: 160 },
  { name: "8 changed lines (small repaint)", lineCount: 8, bytesPerLine: 160 },
  { name: "40 changed lines (full screen)", lineCount: 40, bytesPerLine: 160 },
];

const nodeCounts = [32, 128, 512, 2048];

console.log(`Node ${process.version} | JSON IPC (Node default) | iterations=${ITERATIONS}`);
console.log("Payload: { type:'edits', tree, updates, cursorPosition }\n");

for (const nodes of nodeCounts) {
  const tree = buildTree(nodes);
  const treeJson = jsonBytes({ id: 0, children: tree.children });
  const treeV8 = v8Bytes(tree);

  console.log(`=== region tree: ${nodes} nodes | tree JSON ${fmtBytes(treeJson)} | tree v8 ${fmtBytes(treeV8)} ===`);

  for (const scenario of scenarios) {
    const updates = buildUpdates(1, scenario.lineCount, scenario.bytesPerLine);
    const cursorPosition = { row: 20, col: 7 };

    const before = { type: "edits", tree, updates, cursorPosition };
    const after = { type: "edits", updates, cursorPosition };

    const b = measure(() => jsonBytes(before));
    const a = measure(() => jsonBytes(after));

    const saved = b.bytes - a.bytes;
    const savedPct = (saved / b.bytes) * 100;
    const savedPerSec = saved * 30; // maxFps: 30

    console.log(
      `  ${scenario.name.padEnd(36)} ` +
        `before ${fmtBytes(b.bytes).padStart(9)} (${fmtUs(b.us).padStart(9)})  ->  ` +
        `after ${fmtBytes(a.bytes).padStart(9)} (${fmtUs(a.us).padStart(9)})  ` +
        `saved ${fmtBytes(saved).padStart(8)} (${savedPct.toFixed(1).padStart(5)}%)  ` +
        `@30fps -${fmtBytes(savedPerSec)}/s`
    );
  }

  console.log("");
}

// Side observation: binary line data is inflated by JSON serialization of
// Uint8Array. Shared by both variants, so it is not part of this optimization,
// but it dwarfs the tree once a repaint touches many lines.
console.log("=== side note: Uint8Array over JSON IPC ===");
for (const scenario of scenarios) {
  const updates = buildUpdates(1, scenario.lineCount, scenario.bytesPerLine);
  console.log(
    `  ${scenario.name.padEnd(36)} raw binary ${fmtBytes(v8Bytes(updates)).padStart(9)}  ->  JSON ${fmtBytes(jsonBytes(updates)).padStart(9)}  (${(jsonBytes(updates) / v8Bytes(updates)).toFixed(1)}x)`
  );
}
