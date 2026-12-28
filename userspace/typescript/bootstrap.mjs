// Compile a clean scratch copy of the sources, preserving its directory tree.
import * as std from "std";
import {openProject} from "./compiler.mjs";

const declaration = scriptArgs[1] === "--declaration";
const debug = scriptArgs[1] === "--debug";
const project = openProject(scriptArgs.slice(debug || declaration ? 2 : 1), declaration);
const {diagnostics, outputs} = project.request({op: debug ? "debug" : "emit", revision: 0});
project.dispose();
for (const d of diagnostics) {
    const where = d.path ? d.path + ":" + (d.line + 1) + ":" + (d.column + 1) : "project";
    std.err.puts(where + " TS" + d.code + " " + d.message + "\n");
}
if (diagnostics.length) std.exit(1);
for (const {path} of outputs) {
    const existing = std.open(path, "r");
    if (existing) {
        existing.close();
        throw Error("output exists " + path);
    }
}
for (const {path, text} of outputs) {
    const file = std.open(path, "w");
    if (!file) throw Error("cannot open " + path);
    file.puts(text);
    const failed = file.error();
    if (file.close() < 0 || failed) throw Error("cannot write " + path);
}
