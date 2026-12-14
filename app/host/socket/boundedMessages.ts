// Splits large stream chunks so one RPC message never exceeds the link frame
// limit.
import * as Stream from "effect/Stream";

export const MAX_MESSAGE_BYTES = 1 << 20;

// Conservative upper bound on binary wire size (3 UTF-8 bytes per UTF-16 code
// unit).
function encodedSizeBound(value: unknown): number {
  if (typeof value === "string") return 3 * value.length + 9;
  if (value instanceof Uint8Array) return value.byteLength + 9;
  if (Array.isArray(value)) {
    let size = 9;
    for (const item of value) size += encodedSizeBound(item);
    return size;
  }
  if (typeof value === "object" && value !== null) {
    let size = 9;
    for (const [key, item] of Object.entries(value)) {
      size += 3 * key.length + encodedSizeBound(item);
    }
    return size;
  }
  return 9;
}

export const boundedMessages = <A, E, R>(
  stream: Stream.Stream<A, E, R>,
): Stream.Stream<A, E, R> =>
  stream.pipe(
    Stream.chunks,
    Stream.flatMap((values) => {
      if (values.length <= 1) return Stream.fromArray(values);
      const messages: A[][] = [];
      let message: A[] = [];
      let size = 0;
      for (const value of values) {
        const bound = encodedSizeBound(value);
        if (message.length > 0 && size + bound > MAX_MESSAGE_BYTES) {
          messages.push(message);
          message = [];
          size = 0;
        }
        message.push(value);
        size += bound;
      }
      messages.push(message);
      return Stream.fromArrays(...messages);
    }),
  );
