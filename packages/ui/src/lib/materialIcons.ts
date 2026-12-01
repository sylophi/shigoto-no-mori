import { createExternalStore, type ExternalStore } from "./externalStore.ts";

type LightVariants = {
  fileExtensions?: Record<string, string>;
  fileNames?: Record<string, string>;
  languageIds?: Record<string, string>;
};

export type IconManifest = {
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  folderNames: Record<string, string>;
  folderNamesExpanded: Record<string, string>;
  languageIds: Record<string, string>;
  light?: LightVariants;
  file: string;
  folder: string;
  folderExpanded: string;
};

// The ~440 KB manifest is its own chunk, fetched when the first icon mounts.
// A store rather than a promise, so MaterialIcon paints the moment it lands.
const loaded = createExternalStore<IconManifest | null>(null);
let requested = false;
let attempts = 0;
const MANIFEST_ATTEMPTS = 5;
const MANIFEST_RETRY_MS = 5_000;

function requestManifest(): void {
  if (requested) return;
  requested = true;
  import("material-icon-theme/dist/material-icons.json")
    .then((module) => {
      loaded.publish(module.default as IconManifest);
    })
    .catch(() => {
      // Mounted icons subscribed once and won't ask again, so this retries.
      // A chunk a deploy removed never comes back.
      requested = false;
      attempts += 1;
      if (attempts < MANIFEST_ATTEMPTS) {
        setTimeout(requestManifest, MANIFEST_RETRY_MS);
      }
    });
}

// Subscribing is what asks for it.
export const iconManifestStore: ExternalStore<IconManifest | null> = {
  ...loaded,
  subscribe(listener) {
    requestManifest();
    return loaded.subscribe(listener);
  },
};

// VS Code resolves bare extensions through its language registry, so .ts/.js/.md aren't manifest keys.
// This subset of its associations bridges to languageIds (https://code.visualstudio.com/docs/languages/identifiers).
const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescriptreact",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascriptreact",
  json: "json",
  jsonc: "jsonc",
  json5: "json5",
  md: "markdown",
  markdown: "markdown",
  css: "css",
  scss: "scss",
  sass: "sass",
  less: "less",
  html: "html",
  htm: "html",
  xml: "xml",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  ini: "ini",
  sh: "shellscript",
  bash: "shellscript",
  zsh: "shellscript",
  fish: "shellscript",
  py: "python",
  rb: "ruby",
  go: "go",
  rs: "rust",
  java: "java",
  c: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  h: "c",
  hpp: "cpp",
};

// 'foo.test.ts' tries 'test.ts', then 'ts', as VS Code does.
function* extensionsOf(lower: string): Generator<string> {
  for (let i = 0; i < lower.length; i++) {
    if (lower[i] === ".") {
      const ext = lower.slice(i + 1);
      if (ext.length > 0) yield ext;
    }
  }
}

const EMPTY: Record<string, string> = Object.freeze({});

export function resolveFileIcon(
  m: IconManifest,
  name: string,
  light: boolean,
): string {
  const lower = name.toLowerCase();
  const lightFileNames = light ? (m.light?.fileNames ?? EMPTY) : EMPTY;
  const lightFileExts = light ? (m.light?.fileExtensions ?? EMPTY) : EMPTY;
  const lightLangIds = light ? (m.light?.languageIds ?? EMPTY) : EMPTY;

  const byName = lightFileNames[lower] ?? m.fileNames[lower];
  if (byName) return byName;

  for (const ext of extensionsOf(lower)) {
    const byExt = lightFileExts[ext] ?? m.fileExtensions[ext];
    if (byExt) return byExt;
    const lang = EXTENSION_TO_LANGUAGE[ext];
    if (lang) {
      const byLang = lightLangIds[lang] ?? m.languageIds[lang];
      if (byLang) return byLang;
    }
  }

  return m.file;
}

export function resolveFolderIcon(
  m: IconManifest,
  name: string,
  expanded: boolean,
): string {
  const lower = name.toLowerCase();
  const map = expanded ? m.folderNamesExpanded : m.folderNames;
  return map[lower] ?? (expanded ? m.folderExpanded : m.folder);
}

// Packaged Electron builds with `base: './'` for file://, where a leading slash
// would resolve to the filesystem root.
export function iconUrl(name: string): string {
  return `${import.meta.env.BASE_URL}material-icons/${name}.svg`;
}
