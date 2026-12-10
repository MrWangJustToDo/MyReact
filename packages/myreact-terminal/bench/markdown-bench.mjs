/**
 * Rendering benchmark: ink-stream-markdown + a long markdown document, rendered
 * by the MyReact terminal renderer via the alias loader.
 *
 * Env:
 *   FILE=path.md   render a real markdown file instead of the generated document
 *   SIZE=300      number of repeated markdown blocks (controls document length)
 *   CODE=1        1 to include ```js code fences (requires shiki init), 0 to skip
 *   PROCESS=false true to use renderProcess:true (child worker), false to render in-process
 *   PLAIN=false   true to render the raw text (no markdown parsing) as a baseline
 *   STREAM=false  true to stream the document in CHUNK-byte pieces every INTERVAL ms
 *   FREEZE=false  true to freeze completed markdown blocks via StaticRender, keeping only the tail live
 *   WINDOW=0      diagnostic: render only the last N markdown blocks (bounds the live tree)
 *   COLS=120 ROWS=40
 *
 * Run (stdout redirected because the render worker writes ANSI to fd 1):
 *   node --import ./packages/myreact-terminal/bench/register.mjs \
 *        ./packages/myreact-terminal/bench/markdown-bench.mjs > /dev/null
 */
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { createElement, useEffect, useState } from "react";
import { render, Text, Box, StaticRender } from "ink";
import { StreamMarkdown, initHighlighter } from "ink-stream-markdown";

const SIZE = Number(process.env.SIZE || 300);
const FILE = process.env.FILE;
const CODE = process.env.CODE !== "0";
const PROCESS = process.env.PROCESS === "true";
const COLS = Number(process.env.COLS || 120);
const ROWS = Number(process.env.ROWS || 40);
const STREAM = process.env.STREAM === "true";
const PLAIN = process.env.PLAIN === "true";
const FREEZE = process.env.FREEZE === "true";
const WINDOW = Number(process.env.WINDOW || 0);
const freezeDeps = [COLS];
const CHUNK = Number(process.env.CHUNK || 2000);
const INTERVAL = Number(process.env.INTERVAL || 16);
const MAXFPS = Number(process.env.MAXFPS || 30);
const TIMEOUT = Number(process.env.TIMEOUT || 15000);

function buildMarkdown(n) {
  const parts = [];
  for (let i = 0; i < n; i++) {
    parts.push(`# Section ${i}\n\n`);
    parts.push(`Paragraph ${i}: ${"lorem ipsum dolor sit amet ".repeat(6)}\n\n`);
    parts.push(`- alpha ${i}\n- beta ${i}\n  - nested ${i}\n\n`);
    parts.push(`| key | value |\n| --- | --- |\n| row | ${i} |\n\n`);
    parts.push(`> quote ${i}\n\n`);
    if (CODE) {
      parts.push("```js\nconst value" + i + " = { a: 1, b: [1, 2, 3] };\n```\n\n");
    }
  }
  return parts.join("");
}

const initStart = performance.now();
if (CODE && !PLAIN) {
  await initHighlighter();
}
const initMs = performance.now() - initStart;

const md = FILE ? readFileSync(FILE, "utf8") : buildMarkdown(SIZE);
const plan = buildBlockPlan(md);
let bytesWritten = 0;
const fakeStdout = {
  columns: COLS,
  rows: ROWS,
  isTTY: true,
  write(chunk) {
    bytesWritten += Buffer.byteLength(String(chunk));
    return true;
  },
  on() {},
  off() {},
};

let frames = 0;
let lastFrameAt = 0;
let firstFrameMs = null;
const frameDeltas = [];
const start = performance.now();
const renderStart = performance.now();

// Precompute block strings and the offset at which each becomes complete, so
// per-frame work stays O(visible blocks) instead of re-splitting the document.
function buildBlockPlan(markdown) {
  const lines = markdown.split("\n");
  const blocks = [];
  const ends = [];
  let current = [];
  let inFence = false;
  let offset = 0;

  for (const line of lines) {
    const lineStart = offset;
    offset += line.length + 1;
    const trimmed = line.trimStart();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) inFence = !inFence;

    if (!inFence && line.trim() === "") {
      if (current.length > 0) {
        blocks.push(current.join("\n"));
        ends.push(lineStart);
        current = [];
      }
    } else {
      current.push(line);
    }
  }

  if (current.length > 0) {
    blocks.push(current.join("\n"));
    ends.push(markdown.length);
  }

  return { blocks, ends };
}

function upperBound(sorted, value) {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function streamingState(text) {
  const [shown, setShown] = useState("");

  useEffect(() => {
    let index = 0;
    const timer = setInterval(() => {
      index = Math.min(text.length, index + CHUNK);
      setShown(text.slice(0, index));
      if (index >= text.length) clearInterval(timer);
    }, INTERVAL);

    return () => clearInterval(timer);
  }, [text]);

  return shown;
}

function StreamingApp({ text }) {
  const shown = streamingState(text);

  return createElement(StreamMarkdown, null, shown);
}

function FreezeApp({ text }) {
  const shown = streamingState(text);
  const completed = upperBound(plan.ends, shown.length);
  const tail = shown.slice(completed > 0 ? plan.ends[completed - 1] : 0);

  return createElement(
    Box,
    { flexDirection: "column", width: COLS },
    ...plan.blocks.slice(0, completed).map((block, index) =>
      createElement(StaticRender, {
        key: index,
        width: COLS,
        deps: freezeDeps,
        children: () => createElement(StreamMarkdown, null, block),
      })
    ),
    createElement(StreamMarkdown, { key: "tail" }, tail)
  );
}

function WindowApp({ text }) {
  const shown = streamingState(text);
  const completed = upperBound(plan.ends, shown.length);
  const tail = shown.slice(completed > 0 ? plan.ends[completed - 1] : 0);
  const visible = plan.blocks.slice(Math.max(0, completed - WINDOW), completed);

  return createElement(
    Box,
    { flexDirection: "column", width: COLS },
    ...visible.map((block, index) => createElement(StreamMarkdown, { key: index }, block)),
    createElement(StreamMarkdown, { key: "tail" }, tail)
  );
}

const LiveApp = WINDOW > 0 ? WindowApp : FREEZE ? FreezeApp : StreamingApp;

const element = STREAM
  ? createElement(LiveApp, { text: md })
  : PLAIN
    ? createElement(Text, null, md)
    : createElement(StreamMarkdown, null, md);

const app = render(element, {
  stdout: fakeStdout,
  maxFps: MAXFPS,
  patchConsole: false,
  terminalBuffer: true,
  renderProcess: PROCESS,
  onRender: () => {
    frames++;
    const now = performance.now();
    if (firstFrameMs === null) firstFrameMs = now - renderStart;
    if (lastFrameAt) frameDeltas.push(now - lastFrameAt);
    lastFrameAt = now;
  },
});

// Wait until no new frames arrive for 500ms, or 15s timeout.
let idleSince = performance.now();
let lastFrames = 0;
for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 100));
  if (frames !== lastFrames) {
    lastFrames = frames;
    idleSince = performance.now();
  }
  if (performance.now() - idleSince > 500) break;
  if (performance.now() - start > TIMEOUT) break;
}

const totalMs = performance.now() - start;
const sorted = frameDeltas.slice().sort((a, b) => a - b);
const pct = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);

const result = {
  file: FILE || null,
  size: FILE ? null : SIZE,
  code: CODE,
  process: PROCESS,
  plain: PLAIN,
  freeze: FREEZE,
  window: WINDOW,
  maxFps: MAXFPS,
  stream: STREAM,
  chunk: STREAM ? CHUNK : undefined,
  cols: COLS,
  rows: ROWS,
  mdBytes: Buffer.byteLength(md),
  initMs: Math.round(initMs),
  frames,
  firstFrameMs: firstFrameMs === null ? null : Number(firstFrameMs.toFixed(2)),
  totalMs: Math.round(totalMs),
  bytesWritten,
  kbWritten: Number((bytesWritten / 1024).toFixed(1)),
  perFrameMs: {
    p50: Number(pct(0.5).toFixed(2)),
    p95: Number(pct(0.95).toFixed(2)),
    max: Number((sorted.at(-1) || 0).toFixed(2)),
  },
};

process.stderr.write(JSON.stringify(result) + "\n");
app.unmount();
