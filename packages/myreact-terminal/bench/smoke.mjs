import { createElement } from "react";
import { render, Text } from "ink";

const fakeStdout = {
  columns: 100,
  rows: 30,
  isTTY: true,
  write() {
    return true;
  },
  on() {},
  off() {},
};

let frames = 0;
const app = render(createElement(Text, null, "hello from alias loader"), {
  stdout: fakeStdout,
  maxFps: 30,
  patchConsole: false,
  terminalBuffer: true,
  renderProcess: false,
  onRender: () => {
    frames++;
  },
});

await new Promise((resolve) => setTimeout(resolve, 300));
process.stderr.write(`frames rendered: ${frames}\n`);
app.unmount();
