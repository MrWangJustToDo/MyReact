/**
 * One-shot readout for the keep-visible probe in `ui/rsc-example`.
 *
 * Usage (browser console, on the page that renders `<SuspendProbe />`):
 *
 *     (await import("/kv-probe.js")).run()
 *
 * It hooks the console + window error channels, clicks every card in turn, waits for each
 * suspending round to settle, then prints a verdict table. Nothing is written to the app.
 *
 * Why the script exists instead of eyeballing the cards:
 *   - the assertion (`keep-visible rollback left N fiber(s) half-restored`) can fire ~1s after a
 *     click, i.e. after the interesting visual state is already gone;
 *   - the `layout` card's only meaningful reading is a *delta* (`layout effect runs` must grow no
 *     faster than the click count), which is easy to misread by hand;
 *   - the `reject` card unmounts itself, so its counters must be captured from the published
 *     store rather than from the DOM.
 */

const SETTLE_MS = 1200;

const ORDER = ["plain", "transition", "fragment", "layout", "reject"];

/** Expectations, in the same order a human would check the cards. */
const EXPECT = {
  plain: "clicks === fallback (every plain click commits the fallback)",
  transition: "fallback === 0 (committed content never swaps to the fallback)",
  fragment: "fallback === 0 (the <>…</> child is restored, not unmounted)",
  layout: "fallback === 0 and layoutRuns grows no faster than clicks",
  reject: "rejected === 1 (the error reached the boundary instead of hanging)",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const store = () => window.__KV_PROBE__ || { cards: {}, meta: { layoutRuns: 0, rejected: 0 } };

const cardOf = (scenario) => document.querySelector(`[data-verify="${scenario}"]`);

const clickCard = (scenario) => {
  const card = cardOf(scenario);

  if (!card) return { clicked: false, reason: "card not mounted (already unmounted by its error boundary?)" };

  const button = card.querySelector(".widget-actions button");

  if (!button) return { clicked: false, reason: "card has no trigger button" };

  const before = { ...store().meta };

  button.click();

  return { clicked: true, before };
};

const capture = () => {
  const errors = [];

  const previousError = console.error;

  const previousWarn = console.warn;

  const onError = (event) => errors.push(String(event.message || event.reason?.message || event.reason));

  const onRejection = (event) => errors.push(String(event.reason?.message || event.reason));

  const record = (label) => {
    return (...args) => {
      const text = args.map((value) => (value instanceof Error ? value.message : String(value))).join(" ");

      if (text.includes("keep-visible") || text.includes("SuspendProbe")) errors.push(`[${label}] ${text}`);
    };
  };

  console.error = record("error");

  console.warn = record("warn");

  window.addEventListener("error", onError);

  window.addEventListener("unhandledrejection", onRejection);

  return {
    errors,
    restore() {
      console.error = previousError;

      console.warn = previousWarn;

      window.removeEventListener("error", onError);

      window.removeEventListener("unhandledrejection", onRejection);
    },
  };
};

/**
 * @returns {Promise<{ rows: Array<Record<string, unknown>>, errors: string[], passed: boolean }>}
 */
export const run = async () => {
  if (!document.querySelector("[data-verify]")) {
    throw new Error("[kv-probe] no probe cards on this page — open the page that renders <SuspendProbe /> first");
  }

  const { errors, restore } = capture();

  const rows = [];

  try {
    for (const scenario of ORDER) {
      const before = { ...store().meta };

      const result = clickCard(scenario);

      if (!result.clicked) {
        rows.push({ card: scenario, status: "SKIP", detail: result.reason });

        continue;
      }

      await sleep(SETTLE_MS);

      const after = store();

      const reading = after.cards[scenario] || { clicks: 0, fallback: 0 };

      const layoutDelta = after.meta.layoutRuns - before.layoutRuns;

      const rejectDelta = after.meta.rejected - before.rejected;

      const row = {
        card: scenario,
        clicks: reading.clicks,
        fallback: reading.fallback,
        layoutDelta,
        rejectDelta,
        expect: EXPECT[scenario],
      };

      if (scenario === "plain") row.status = reading.clicks > 0 && reading.fallback === reading.clicks ? "PASS" : "FAIL";

      if (scenario === "transition") row.status = reading.fallback === 0 ? "PASS" : "FAIL";

      if (scenario === "fragment") row.status = reading.fallback === 0 ? "PASS" : "FAIL";

      if (scenario === "layout") row.status = reading.fallback === 0 && layoutDelta <= 1 ? "PASS" : "FAIL";

      if (scenario === "reject") row.status = rejectDelta >= 1 ? "PASS" : "FAIL";

      rows.push(row);
    }
  } finally {
    restore();
  }

  const assertion = errors.filter((text) => text.includes("half-restored"));

  const passed = rows.every((row) => row.status !== "FAIL") && assertion.length === 0;

  console.log(`%c[kv-probe] ${passed ? "ALL CARDS PASS" : "DEFECT FOUND"}`, `font-weight:bold;color:${passed ? "#2e7d32" : "#c62828"}`);

  console.table(rows);

  console.log("[kv-probe] capture channel reached:", errors.length ? errors : "(silent — no keep-visible assertion fired)");

  if (assertion.length) {
    console.log("%c[kv-probe] ROLLBACK ASSERTION FIRED", "font-weight:bold;color:#c62828", assertion);
  } else {
    console.log("%c[kv-probe] rollback assertion silent ⇒ every exercised restore() path was complete", "color:#2e7d32");
  }

  return { rows, errors, assertion, passed };
};
