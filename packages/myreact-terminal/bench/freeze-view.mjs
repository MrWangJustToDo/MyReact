/**
 * Visual block-freezing benchmark.
 *
 * Streams a long markdown document in a chat-like pane (auto-scrolled to the
 * bottom) and pins a live stats footer with a frame-time sparkline. In compare
 * mode it runs a LIVE phase and then a FREEZE phase on the same document, so
 * you can watch the frame-time bars change.
 *
 * Run:
 *   node packages/myreact-terminal/bench/freeze-view.mjs
 *
 * Env:
 *   MODE=compare   compare | live | freeze
 *   SIZE=200       repeated markdown sections
 *   CHUNK=400      bytes appended per update
 *   INTERVAL=16    ms between updates
 *   MAXFPS=1000    renderer throttle (1000 = raw compute; 30 = app default)
 *   COLS / ROWS    override terminal size
 *   CODE=0         1 to include ```js fences (initializes shiki)
 *   PROCESS=false  true for renderProcess:true
 *   CAPTURE=0      1 to render to a fake stdout and print the final screen
 *   CAPTURE_MS=4000
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const REGISTER = fileURLToPath(new URL("./register.mjs", import.meta.url));
const IS_CHILD = process.env.FREEZE_VIEW_CHILD === "1";

const BARS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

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
  const run = spawnSync(process.execPath, ["--import", REGISTER, SELF], {
    stdio: "inherit",
    env: { ...process.env, FREEZE_VIEW_CHILD: "1" },
  });
  process.exit(run.status ?? 0);
};

const child = async () => {
  const { createElement, useEffect, useRef, useState } = await import("react");
  const { render, Text, Box, StaticRender, getExistInstance } = await import("ink");
  const { parseMarkdown, renderNodesToString, defaultTheme, initHighlighter } = await import("ink-stream-markdown");

  const mode = process.env.MODE || "compare";
  const size = Number(process.env.SIZE || 200);
  const chunk = Number(process.env.CHUNK || 400);
  const interval = Number(process.env.INTERVAL || 16);
  const maxFps = Number(process.env.MAXFPS || 1000);
  const code = process.env.CODE === "1";
  const processMode = process.env.PROCESS === "true";
  const capture = process.env.CAPTURE === "1";
  const captureMs = Number(process.env.CAPTURE_MS || 4000);

  const columns = Number(process.env.COLS || (capture ? 120 : process.stdout.columns || 120));
  const rows = Number(process.env.ROWS || (capture ? 40 : process.stdout.rows || 40));
  // Reserve the last column for the scrollbar so it does not overlay content.
  const contentWidth = Math.max(10, columns - 1);
  const theme = { ...defaultTheme, width: contentWidth };
  const phases = mode === "compare" ? ["live", "freeze"] : [mode === "freeze" ? "freeze" : "live"];

  if (code) await initHighlighter();

  const md = buildMarkdown(size, code);

  const metrics = {
    deltas: [],
    frames: 0,
    lastFrameAt: 0,
    phaseStart: performance.now(),
    frozen: 0,
    tailBytes: 0,
  };

  const resetMetrics = () => {
    metrics.deltas.length = 0;
    metrics.frames = 0;
    metrics.lastFrameAt = 0;
    metrics.phaseStart = performance.now();
    metrics.frozen = 0;
    metrics.tailBytes = 0;
  };

  const percentile = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0);
  const summarize = () => {
    const sorted = metrics.deltas.slice().sort((a, b) => a - b);
    return { frames: metrics.frames, p50: percentile(sorted, 0.5), p95: percentile(sorted, 0.95), max: sorted[sorted.length - 1] ?? 0 };
  };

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
          style: { flexShrink: 0 },
          children: () => createElement(Text, null, renderNodesToString([node], theme)),
        })
      );
      leaves.push(createElement(Box, { key: `s${index}`, height: 1, flexShrink: 0 }));
    }
    if (tailIndex >= 0) {
      leaves.push(createElement(Box, { key: "tail", flexShrink: 0 }, createElement(Text, null, renderNodesToString([nodes[tailIndex]], theme))));
    }
    return createElement(Box, { flexDirection: "column", width, flexShrink: 0 }, ...leaves);
  };

  function Phase({ phase, text, onDone }) {
    const [shown, setShown] = useState("");

    useEffect(() => {
      let index = 0;
      let endTimer;
      const timer = setInterval(() => {
        index = Math.min(text.length, index + chunk);
        setShown(text.slice(0, index));
        if (index >= text.length) {
          clearInterval(timer);
          endTimer = setTimeout(onDone, 900);
        }
      }, interval);
      return () => {
        clearInterval(timer);
        if (endTimer) clearTimeout(endTimer);
      };
    }, [text]);

    const nodes = parseMarkdown(shown);
    const tailIndex = nodes.length - 1;

    metrics.frozen = phase === "freeze" ? Math.max(0, tailIndex) : 0;
    metrics.nodes = Math.max(0, tailIndex + 1);
    metrics.tailBytes = tailIndex >= 0 ? renderNodesToString([nodes[tailIndex]], theme).length : 0;

    if (phase === "freeze") return buildFreeze(nodes, contentWidth);
    return createElement(Box, { flexShrink: 0, width: contentWidth }, createElement(Text, null, renderNodesToString(nodes, theme)));
  }

  const sparkline = (deltas, width) => {
    const count = Math.max(8, Math.min(80, width - 4));
    const recent = deltas.slice(-count);
    return createElement(
      Text,
      null,
      ...recent.map((delta, index) => {
        const level = Math.min(7, Math.floor((delta / 100) * 8));
        const color = delta >= 67 ? "red" : delta >= 34 ? "yellow" : "green";
        return createElement(Text, { key: index, color }, BARS[level]);
      })
    );
  };

  function App() {
    const [phaseIndex, setPhaseIndex] = useState(0);
    const [summaries, setSummaries] = useState([]);
    const [done, setDone] = useState(false);
    const phase = phases[phaseIndex];

    const handleDone = () => {
      const summary = summarize();
      setSummaries((previous) => [...previous, { phase, ...summary }]);
      if (phaseIndex + 1 < phases.length) {
        resetMetrics();
        setPhaseIndex(phaseIndex + 1);
      } else {
        setDone(true);
      }
    };

    const sorted = metrics.deltas.slice().sort((a, b) => a - b);
    const last = metrics.deltas[metrics.deltas.length - 1] ?? 0;
    const elapsed = ((performance.now() - metrics.phaseStart) / 1000).toFixed(1);
    const sizeLabel = `${(md.length / 1024).toFixed(1)}KB`;

    return createElement(
      Box,
      { flexDirection: "column", height: rows, width: columns },
      createElement(Box, { height: 1, flexShrink: 0 }, createElement(Text, { backgroundColor: "blue", color: "white" }, ` MODE ${phase.toUpperCase()}  ${phaseIndex + 1}/${phases.length} `)),
      createElement(
        Box,
        {
          flexGrow: 1,
          flexShrink: 1,
          overflowY: "scroll",
          overflowX: "hidden",
          scrollTop: Number.MAX_SAFE_INTEGER,
          flexDirection: "column",
          width: columns,
        },
        createElement(Phase, { key: phase, phase, text: md, onDone: handleDone })
      ),
      createElement(
        Box,
        { height: 6, flexShrink: 0, flexDirection: "column", paddingX: 1 },
        createElement(Text, null, `doc ${sizeLabel}  chunk ${chunk}B  maxFps ${maxFps}  cols ${columns}`),
        createElement(
          Text,
          null,
          `last ${last.toFixed(1)}ms  p50 ${percentile(sorted, 0.5).toFixed(1)}  p95 ${percentile(sorted, 0.95).toFixed(1)}  max ${(sorted[sorted.length - 1] ?? 0).toFixed(1)}  frames ${metrics.frames}`
        ),
        createElement(Text, null, `blocks ${metrics.nodes ?? 0}  frozen ${metrics.frozen}  tail ${metrics.tailBytes}B  elapsed ${elapsed}s`),
        sparkline(metrics.deltas, columns),
        createElement(Text, { dimColor: true }, summaries.length ? summaries.map((summary) => `${summary.phase.toUpperCase()} p50 ${summary.p50.toFixed(1)}`).join("   |   ") : "…"),
        createElement(Text, { dimColor: true }, done ? "done — Ctrl+C to exit" : "streaming…")
      )
    );
  }

  const element = createElement(App);
  const onRender = () => {
    const now = performance.now();
    metrics.frames++;
    if (metrics.lastFrameAt) metrics.deltas.push(now - metrics.lastFrameAt);
    metrics.lastFrameAt = now;
  };
  const renderOptions = { maxFps, patchConsole: false, terminalBuffer: true, renderProcess: processMode, onRender };

  if (capture) {
    const fakeStdout = { columns, rows, isTTY: true, write: () => true, on() {}, off() {} };
    const app = render(element, { ...renderOptions, stdout: fakeStdout });
    await new Promise((resolve) => setTimeout(resolve, captureMs));
    const state = getExistInstance(fakeStdout).terminalBuffer.workerInstance.getExpectedState();
    const lines = state.screen.map((line) => (line?.text ?? "").trimEnd());
    app.unmount();
    process.stderr.write(`${lines.join("\n")}\n`);
    process.exit(0);
  }

  render(element, renderOptions);
};

if (IS_CHILD) {
  await child();
} else {
  parent();
}
