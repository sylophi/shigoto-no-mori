// @vitejs/plugin-react runs Oxc with no babel option, so run React Compiler via @rolldown/plugin-babel.
import { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";

export const REACT_COMPILER_OPTIONS = {};

export function reactCompiler() {
  return babel({ presets: [reactCompilerPreset(REACT_COMPILER_OPTIONS)] });
}
