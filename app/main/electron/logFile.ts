import log from "electron-log/main";

const trace = log.create({ logId: "trace" });

// Call after app.setName so electron-log resolves the right logs folder.
export function captureConsoleToFile(): void {
  log.transports.console.format = "{text}";
  Object.assign(console, log.functions);
  trace.transports.console.level = false;
  trace.transports.ipc.level = false;
  trace.transports.file.fileName = "trace.log";
  trace.transports.file.format = "{text}";
}

export function writeTraceLine(line: string): void {
  trace.info(line);
}
