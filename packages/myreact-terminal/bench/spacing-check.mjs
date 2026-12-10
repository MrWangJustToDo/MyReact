/**
 * Verifies that splitting rendered markdown into per-block leaves separated by
 * one blank line produces the same screen as one Text with blocks joined by
 * "\n\n". Uses the normal render path (terminalBuffer, in-process worker) so
 * StaticRender is exercised exactly as the app runs it.
 *
 * String equivalence is guaranteed by ink-stream-markdown:
 *   renderNodesToString = nodes.map(renderNode).map(strip).join("\n\n")
 *
 * Run:
 *   node --import ./packages/myreact-terminal/bench/register.mjs \
 *        ./packages/myreact-terminal/bench/spacing-check.mjs
 */
import { createElement } from "react";
import { Box, Text, StaticRender, render, getExistInstance } from "ink";

const WIDTH = 40;
const ROWS = 24;
const blocks = ["# Heading", "paragraph one wraps here", "- alpha\n- beta"];

const makeStdout = () => ({ columns: WIDTH, rows: ROWS, isTTY: true, write: () => true, on() {}, off() {} });

const lineText = (line) => (typeof line === "string" ? line : (line?.text ?? "")).trimEnd();
const trimTrailing = (lines) => {
  let end = lines.length;
  while (end > 0 && lines[end - 1] === "") end--;
  return lines.slice(0, end);
};

async function capture(element) {
  const stdout = makeStdout();
  const app = render(element, { stdout, maxFps: 1000, terminalBuffer: true, renderProcess: false, patchConsole: false });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const state = getExistInstance(stdout).terminalBuffer.workerInstance.getExpectedState();
  const lines = trimTrailing(state.screen.map(lineText));
  app.unmount();
  await new Promise((resolve) => setTimeout(resolve, 50));
  return lines;
}

const singleText = createElement(Text, null, blocks.join("\n\n"));

const perBlock = createElement(
  Box,
  { flexDirection: "column", width: WIDTH },
  ...blocks.flatMap((block, index) => {
    const nodes = [createElement(Text, { key: `b${index}` }, block)];
    if (index < blocks.length - 1) nodes.push(createElement(Box, { key: `s${index}`, height: 1 }));
    return nodes;
  })
);

const perBlockStatic = createElement(
  Box,
  { flexDirection: "column", width: WIDTH },
  ...blocks.flatMap((block, index) => {
    const nodes = [
      createElement(StaticRender, {
        key: `b${index}`,
        width: WIDTH,
        deps: [WIDTH],
        children: () => createElement(Text, null, block),
      }),
    ];
    if (index < blocks.length - 1) nodes.push(createElement(Box, { key: `s${index}`, height: 1 }));
    return nodes;
  })
);

const expected = await capture(singleText);
const perBlockLines = await capture(perBlock);
const staticLines = await capture(perBlockStatic);

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

console.log(JSON.stringify({ expected, perBlock: perBlockLines, static: staticLines, perBlockEqual: same(expected, perBlockLines), staticEqual: same(expected, staticLines) }, null, 2));

process.exit(same(expected, perBlockLines) && same(expected, staticLines) ? 0 : 1);
