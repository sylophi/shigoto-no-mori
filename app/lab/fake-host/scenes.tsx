import { createRoot } from "react-dom/client";
import "./scenes.css";
import "@shigomori/ui/styles/fonts.css";
import { windowShell } from "@shigomori/ui/scenes/frame.tsx";
import { type Scene, scenes } from "@shigomori/ui/scenes/index.ts";
import { ThemeRootProvider } from "@shigomori/ui/root.tsx";
import { applyPose, pose } from "./pose";
import { DESKTOP, type WindowPose, windows } from "./windows";

applyPose();
const root = document.getElementById("root");
if (!root) throw new Error("#root missing from scenes.html");
document.documentElement.style.colorScheme = root.style.colorScheme;
const picked = pose.get("scene");
const scene: Scene | undefined = picked
  ? scenes[picked as keyof typeof scenes]
  : undefined;

// What scene compare reads a window from: where it opens, its size, and the
// steps that pose it.
function WindowLink({ name, window }: { name: string; window: WindowPose }) {
  const theme = pose.get("theme");
  const [path, search] = window.path.split("?");
  const posed = new URLSearchParams(search);
  if (theme !== null) posed.set("theme", theme);
  return (
    <li>
      <a
        className="underline"
        href={`${path}?${posed}`}
        data-window={name}
        data-size={(window.size ?? DESKTOP).join("x")}
        data-steps={JSON.stringify(window.steps ?? [])}
      >
        {name}
      </a>
      {window.steps && (
        <code className="ml-2 text-xs text-muted-foreground">
          {JSON.stringify(window.steps)}
        </code>
      )}
    </li>
  );
}

if (scene) {
  root.dataset["shell"] = windowShell(scene.window);
  const [width, height] = scene.size;
  root.style.width = `${width}px`;
  root.style.height = `${height}px`;
  createRoot(root).render(
    <ThemeRootProvider value={root}>
      <scene.Scene />
    </ThemeRootProvider>,
  );
} else {
  createRoot(root).render(
    <div className="flex flex-col gap-4 p-6 text-sm">
      <h2>Scenes</h2>
      <ul>
        {Object.keys(scenes).map((key) => (
          <li key={key}>
            <a className="underline" href={`?scene=${key}`}>
              {key}
            </a>
          </li>
        ))}
      </ul>
      <h2>Windows, on the fake host</h2>
      <ul>
        {Object.entries<WindowPose>(windows).map(([key, window]) => (
          <WindowLink key={key} name={key} window={window} />
        ))}
      </ul>
    </div>,
  );
}
