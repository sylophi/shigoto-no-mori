import { connect, type Socket } from "node:net";

function dialOnce(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const dialing = connect({ host, port });
    const onError = (error: Error) => reject(error);
    dialing.once("error", onError);
    // A wedged listener (SYN dropped, backlog full) answers neither connect nor
    // error.
    dialing.setTimeout(timeoutMs, () => {
      dialing.destroy();
      reject(new Error("dial timed out"));
    });
    dialing.once("connect", () => {
      dialing.setTimeout(0);
      dialing.off("error", onError);
      resolve(dialing);
    });
  });
}

const isRefused = (error: unknown) =>
  (error as { code?: string } | null)?.code === "ECONNREFUSED";

// Dev servers that bind localhost on a modern node land on ::1 alone. Only a
// refusal falls through: a timed-out v4 dial already spent the deadline.
export async function dialLoopback(
  port: number,
  timeoutMs: number,
): Promise<Socket> {
  try {
    return await dialOnce("127.0.0.1", port, timeoutMs);
  } catch (error) {
    if (!isRefused(error)) throw error;
    return dialOnce("::1", port, timeoutMs);
  }
}

// Any failure reads as not listening: the probe only informs a status dot.
export async function isLoopbackPortListening(
  port: number,
  timeoutMs: number,
): Promise<boolean> {
  try {
    const socket = await dialLoopback(port, timeoutMs);
    // A clean FIN, so the server does not log the probe as a reset. The server
    // may reset first, and one that never answers the FIN would hold the socket
    // open.
    socket.on("error", () => {});
    socket.setTimeout(timeoutMs, () => socket.destroy());
    socket.unref();
    socket.resume();
    socket.end();
    return true;
  } catch {
    return false;
  }
}
