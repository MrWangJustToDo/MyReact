/**
 * Streaming HTML helpers for RSC SSR.
 *
 * The Flight payload is injected just before `</body>` (after the SSR root has
 * closed), never in the middle of the root markup: the client bootstrap is a
 * deferred module, so the inline Flight scripts only need to run before the
 * document finishes parsing.
 */

const encoder = new TextEncoder();

/**
 * Prefix the SSR root stream with the document shell and close it afterwards.
 */
export function concatHtmlStream(prefix: string, body: ReadableStream<Uint8Array>, suffix: string): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let canceled = false;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(prefix));

      reader = body.getReader();

      const pump = (): Promise<void> =>
        reader!.read().then(
          ({ done, value }) => {
            if (canceled) return;

            if (done) {
              controller.enqueue(encoder.encode(suffix));
              controller.close();
              return;
            }

            controller.enqueue(value);

            return pump();
          },
          (error) => {
            if (!canceled) controller.error(error);
          }
        );

      void pump();
    },
    cancel(reason) {
      canceled = true;
      void reader?.cancel(reason);
    },
  });
}

/**
 * Transform a full HTML stream so the Flight payload scripts are written right
 * before `</body>`. Only a small tail is buffered to detect a split tag.
 */
export function injectRSCPayloadAtEnd(rscStream: ReadableStream<Uint8Array>, options?: { nonce?: string }): TransformStream<Uint8Array, Uint8Array> {
  const decoder = new TextDecoder();
  const nonce = options?.nonce;

  let pending = "";
  let injected = false;

  const writeFlightData = async (controller: TransformStreamDefaultController<Uint8Array>) => {
    const reader = rscStream.getReader();
    const flightDecoder = new TextDecoder("utf-8", { fatal: true });

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        try {
          const text = flightDecoder.decode(value, { stream: true });
          if (text) enqueueFlightChunk(controller, JSON.stringify(text), nonce);
        } catch {
          enqueueFlightChunk(controller, `Uint8Array.from(atob(${JSON.stringify(toBase64(value))}), m => m.codePointAt(0))`, nonce);
        }
      }

      const remaining = flightDecoder.decode();
      if (remaining) enqueueFlightChunk(controller, JSON.stringify(remaining), nonce);
    } finally {
      reader.releaseLock();
    }
  };

  return new TransformStream<Uint8Array, Uint8Array>({
    async transform(chunk, controller) {
      if (injected) {
        const text = decoder.decode(chunk, { stream: true });
        if (text) controller.enqueue(encoder.encode(text));
        return;
      }

      pending += decoder.decode(chunk, { stream: true });

      const index = pending.toLowerCase().indexOf("</body>");

      if (index === -1) {
        // Keep a small tail so a `</body>` split across chunks is still found.
        const keep = 16;

        if (pending.length > keep) {
          controller.enqueue(encoder.encode(pending.slice(0, -keep)));
          pending = pending.slice(-keep);
        }

        return;
      }

      controller.enqueue(encoder.encode(pending.slice(0, index)));
      pending = pending.slice(index + "</body>".length);

      await writeFlightData(controller);

      controller.enqueue(encoder.encode("</body>"));
      controller.enqueue(encoder.encode(pending));

      pending = "";
      injected = true;
    },
    async flush(controller) {
      if (!injected) {
        // Fragment shell without a body tag: append the payload at the end.
        await writeFlightData(controller);
      }

      const remaining = decoder.decode();
      if (remaining) controller.enqueue(encoder.encode(remaining));
      if (pending) controller.enqueue(encoder.encode(pending));
    },
  });
}

function enqueueFlightChunk(controller: TransformStreamDefaultController<Uint8Array>, payload: string, nonce?: string) {
  const script = `<script${nonce ? ` nonce="${nonce}"` : ""}>${escapeScript(`(self.__FLIGHT_DATA||=[]).push(${payload})`)}</script>`;

  controller.enqueue(encoder.encode(script));
}

function escapeScript(script: string) {
  return script.replace(/<!--/g, "<\\!--").replace(/<\/(script)/gi, "</\\$1");
}

function toBase64(value: Uint8Array) {
  let binary = "";

  for (let i = 0; i < value.length; i++) {
    binary += String.fromCharCode(value[i]);
  }

  return btoa(binary);
}
