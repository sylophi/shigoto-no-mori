const SERVICE_MODULE = /(?:^|[\\/])[A-Z][A-Za-z0-9]*\.m?ts$/;

export function isServiceModule(filename: string): boolean {
  return SERVICE_MODULE.test(filename);
}
