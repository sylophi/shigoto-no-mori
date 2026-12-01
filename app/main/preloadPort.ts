// Relays the MessagePort via postMessage because contextBridge cannot transfer
// ports.
import { ipcRenderer } from "electron";
import { SHELL_PORT_CHANNEL } from "@shared/ipc/shell";

export function requestShellPort(): void {
  ipcRenderer.once(SHELL_PORT_CHANNEL, (event) => {
    window.postMessage(SHELL_PORT_CHANNEL, "*", [...event.ports]);
  });
  ipcRenderer.send(SHELL_PORT_CHANNEL);
}
