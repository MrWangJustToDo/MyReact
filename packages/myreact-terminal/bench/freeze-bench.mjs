/**
 * Block-freezing benchmark for a long, actively streaming markdown message.
 *
 * It compares two ways to render the same stream:
 *   live    - one <Text> with renderNodesToString(parseMarkdown(text)) every frame
 *             (what StreamMarkdown does today)
 *   freeze  - completed top-level nodes become <StaticRender> leaves, only the
 *             last node stays live; blocks are separated by one blank line
 *
 * Both modes use ink-stream-markdown's parseMarkdown + renderNodesToString, so
 * freeze does not re-parse or re-render completed blocks.
 *
 * Run (plain node; the parent spawns children with the alias loader):
 *   node packages/myreact-terminal/bench/freeze-bench.mjs
 *
 * Env:
 *   SIZE=300      repeated markdown sections (controls document length)
 *   CHUNK=400     bytes appended per update
 *   INTERVAL=16   ms between updates
 *   MAXFPS=30     renderer throttle (set 1000 to measure raw compute)
 *   COLS=120 ROWS=40
 *   CODE=0        1 to include ```js fences (initializes shiki)
 *   PROCESS=false true to use renderProcess:true (child worker)
 *   TIMEOUT=60000 ms cap per run
 *   VERIFY_SIZE=4 sections used for the screen-equality check
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const REGISTER = fileURLToPath(new URL("./register.mjs", import.meta.url));
const IS_CHILD = process.env.FREEZE_BENCH_CHILD === "1";

const CONFIG_KEYS = ["SIZE", "CHUNK", "INTERVAL", "MAXFPS", "COLS", "ROWS", "CODE", "PROCESS", "TIMEOUT", "VERIFY_SIZE"];

const buildMarkdown = (sections, code) => {
  const parts = [];
  for (let i = 0; i < sections; i++) {
    parts.push(`# Section ${i}\n\n`);
    parts.push(`Paragraph ${i}: ${"lorem ipsum dolor sit amet ".repeat(6)}\n\n`);
    parts.push(`- alpha ${i}\n- beta ${i}\n  - nested ${i}\n\n`);
    parts.push(`| key | value |\n| --- | --- |\n| row | ${i} |\n\n`);
    parts.push(`> quote ${i}\n\n`);
    if (code) parts.push("```js\nconst value" + i + " = { a: 1, b: [1, 2, 3] };\n```\n\n");
  }
  return parts.join("");
};

const parent = () => {
  const config = Object.fromEntries(CONFIG_KEYS.map((key) => [key, process.env[key]]));
  const results = {};

  for (const mode of ["live", "freeze", "verify"]) {
    const run = spawnSync(process.execPath, ["--import", REGISTER, SELF], {
      env: { ...process.env, FREEZE_BENCH_CHILD: "1", MODE: mode },
      stdio: ["ignore", "ignore", "pipe"],
      encoding: "utf8",
      timeout: Number(process.env.TIMEOUT || 60000) + 60000,
    });

    const result = parseResult(run.stderr || "");
    if (!result) {
      console.error(`[freeze-bench] ${mode} run failed (exit ${run.status}, signal ${run.signal})`);
      if (run.stderr) console.error(run.stderr.trim().slice(-2000));
      process.exit(1);
    }
    results[mode] = result;
  }

  printTable(results, config);
};

const parseResult = (stderr) => {
  for (const line of stderr.split("\n").reverse()) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed.mode === "string") return parsed;
    } catch {
      // not the result line
    }
  }
  return undefined;
};

const printTable = (results, config) => {
  const { live, freeze, verify } = results;
  const fmt = (value) => (typeof value === "number" ? value.toFixed(2) : "n/a");
  const delta = (a, b) => (a > 0 ? `${(((b - a) / a) * 100).toFixed(1)}%` : "n/a");
  // With renderProcess:true the worker owns fd 1, so the fake stdout sees no writes.
  const bytesText = (value) => (config.PROCESS === "true" ? "n/a" : `${(value / 1024).toFixed(1)}KB`);

  console.log("");
  console.log("=== block freezing benchmark ===");
  console.log(
    `doc=${(live.mdBytes / 1024).toFixed(1)}KB chunk=${config.CHUNK || 400}B maxFps=${config.MAXFPS || 30} ` +
      `cols=${config.COLS || 120} renderProcess=${config.PROCESS === "true"} code=${config.CODE === "1"}`
  );
  console.log("");
  console.log("mode     frames   p50(ms)   p95(ms)   max(ms)   total(ms)   first(ms)   bytes");
  console.log(
    `live     ${String(live.frames).padEnd(8)} ${fmt(live.p50).padStart(8)} ${fmt(live.p95).padStart(9)} ${fmt(live.max).padStart(9)} ` +
      `${fmt(live.totalMs).padStart(10)} ${fmt(live.firstFrameMs).padStart(11)} ${bytesText(live.bytes).padStart(8)}`
  );
  console.log(
    `freeze   ${String(freeze.frames).padEnd(8)} ${fmt(freeze.p50).padStart(8)} ${fmt(freeze.p95).padStart(9)} ${fmt(freeze.max).padStart(9)} ` +
      `${fmt(freeze.totalMs).padStart(10)} ${fmt(freeze.firstFrameMs).padStart(11)} ${bytesText(freeze.bytes).padStart(8)}`
  );
  console.log(
    `delta    ${String(freeze.frames - live.frames).padEnd(8)} ${delta(live.p50, freeze.p50).padStart(8)} ` +
      `${delta(live.p95, freeze.p95).padStart(9)} ${delta(live.max, freeze.max).padStart(9)} ` +
      `${delta(live.totalMs, freeze.totalMs).padStart(10)}`
  );
  console.log("");
  console.log(`output equal (string): ${live.outputEqual && freeze.outputEqual ? "yes" : "NO"}`);
  console.log(`output equal (screen): ${verify.screenEqual ? "yes" : "NO"} (${verify.screenLines} lines checked, ${verify.verifySize} sections)`);
  if (!verify.screenEqual) {
    console.log("");
    console.log("live screen:");
    console.log(verify.liveScreen.join("\n"));
    console.log("");
    console.log("freeze screen:");
    console.log(verify.freezeScreen.join("\n"));
  }
  console.log("");
  console.log("Tip: MAXFPS=1000 isolates compute from the 30fps throttle.");
  console.log("");
};

const child = async () => {
  const { createElement, useEffect, useState } = await import("react");
  const { render, Text, Box, StaticRender, getExistInstance } = await import("ink");
  const { parseMarkdown, renderNodesToString, defaultTheme, initHighlighter } = await import("ink-stream-markdown");

  const size = Number(process.env.SIZE || 300);
  const chunk = Number(process.env.CHUNK || 400);
  const interval = Number(process.env.INTERVAL || 16);
  const maxFps = Number(process.env.MAXFPS || 30);
  const cols = Number(process.env.COLS || 120);
  const rows = Number(process.env.ROWS || 40);
  const code = process.env.CODE === "1";
  const timeout = Number(process.env.TIMEOUT || 60000);
  const verifySize = Number(process.env.VERIFY_SIZE || 4);
  const mode = process.env.MODE;

  if (code) await initHighlighter();

  const theme = { ...defaultTheme, width: cols };
  const md = buildMarkdown(size, code);

  const makeStdout = () => ({
    columns: cols,
    rows,
    isTTY: true,
    write: () => true,
    on() {},
    off() {},
  });

  const buildFreeze = (nodes, width) => {
    const tailIndex = nodes.length - 1;
    const leaves = [];

    for (let index = 0; index < tailIndex; index++) {
      const node = nodes[index];
      leaves.push(
        createElement(StaticRender, {
          key: `b${index}`,
          width,
          deps: [width],
          children: () => createElement(Text, null, renderNodesToString([node], theme)),
        })
      );
      leaves.push(createElement(Box, { key: `s${index}`, height: 1 }));
    }

    if (tailIndex >= 0) {
      leaves.push(createElement(Text, { key: "tail" }, renderNodesToString([nodes[tailIndex]], theme)));
    }

    return createElement(Box, { flexDirection: "column", width }, ...leaves);
  };

  if (mode === "verify") {
    const small = buildMarkdown(verifySize, code);

    const captureScreen = async (element) => {
      const stdout = makeStdout();
      const app = render(element, { stdout, maxFps: 1000, patchConsole: false, terminalBuffer: true, renderProcess: false });
      await new Promise((resolve) => setTimeout(resolve, 200));
      const state = getExistInstance(stdout).terminalBuffer.workerInstance.getExpectedState();
      const lines = state.screen.map((line) => (line?.text ?? "").trimEnd());
      while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
      app.unmount();
      await new Promise((resolve) => setTimeout(resolve, 50));
      return lines;
    };

    const smallNodes = parseMarkdown(small);
    const liveScreen = await captureScreen(createElement(Text, null, renderNodesToString(smallNodes, theme)));
    const freezeScreen = await captureScreen(buildFreeze(smallNodes, cols));
    const same = JSON.stringify(liveScreen) === JSON.stringify(freezeScreen);

    await emit({
      mode: "verify",
      verifySize,
      screenEqual: same,
      screenLines: liveScreen.length,
      liveScreen,
      freezeScreen,
    });
    return;
  }

  const useStream = (text) => {
    const [shown, setShown] = useState("");
    useEffect(() => {
      let index = 0;
      const timer = setInterval(() => {
        index = Math.min(text.length, index + chunk);
        setShown(text.slice(0, index));
        if (index >= text.length) clearInterval(timer);
      }, interval);
      return () => clearInterval(timer);
    }, [text]);
    return shown;
  };

  function LiveApp({ text }) {
    const shown = useStream(text);
    return createElement(Text, null, renderNodesToString(parseMarkdown(shown), theme));
  }

  function FreezeApp({ text }) {
    const shown = useStream(text);
    return buildFreeze(parseMarkdown(shown), cols);
  }

  let frames = 0;
  let lastFrameAt = 0;
  let firstFrameMs = null;
  const deltas = [];
  let bytes = 0;
  const stdout = makeStdout();
  const originalWrite = stdout.write;
  stdout.write = (value) => {
    bytes += Buffer.byteLength(String(value));
    return originalWrite(value);
  };

  const startedAt = performance.now();
  const app = render(createElement(mode === "freeze" ? FreezeApp : LiveApp, { text: md }), {
    stdout,
    maxFps,
    patchConsole: false,
    terminalBuffer: true,
    renderProcess: process.env.PROCESS === "true",
    onRender: () => {
      frames++;
      const now = performance.now();
      if (firstFrameMs === null) firstFrameMs = now - startedAt;
      if (lastFrameAt) deltas.push(now - lastFrameAt);
      lastFrameAt = now;
    },
  });

  let idleSince = performance.now();
  let lastFrames = 0;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    if (frames !== lastFrames) {
      lastFrames = frames;
      idleSince = performance.now();
    }
    if (performance.now() - idleSince > 500) break;
    if (performance.now() - startedAt > timeout) break;
  }

  const totalMs = performance.now() - startedAt;
  const sorted = deltas.slice().sort((a, b) => a - b);
  const percentile = (p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);

  const allNodes = parseMarkdown(md);
  const expected = renderNodesToString(allNodes, theme);
  const completed = allNodes.slice(0, -1);
  const tail = allNodes.length > 0 ? renderNodesToString([allNodes[allNodes.length - 1]], theme) : "";
  const actual = completed.length > 0 && allNodes.length > 0 ? `${completed.map((node) => renderNodesToString([node], theme)).join("\n\n")}\n\n${tail}` : tail || completed.map((node) => renderNodesToString([node], theme)).join("\n\n");

  app.unmount();

  await emit({
    mode,
    mdBytes: md.length,
    frames,
    firstFrameMs,
    totalMs,
    bytes,
    p50: percentile(0.5),
    p95: percentile(0.95),
    max: sorted.length ? sorted[sorted.length - 1] : 0,
    outputEqual: expected === actual,
  });
};

const emit = (result) =>
  new Promise((resolve) => {
    process.stderr.write(JSON.stringify(result) + "\n", () => {
      resolve();
      process.exit(0);
    });
  });

if (IS_CHILD) {
  await child();
} else {
  parent();
}
