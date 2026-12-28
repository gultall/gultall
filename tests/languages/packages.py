"""Independent producer for frozen API 1 package fixtures."""

import json
import struct
from pathlib import Path


def package(code, graphical=False, *, extras=(), api=1, version=1, mutate=None):
    payload = bytearray()
    index = {"manifest": {"id": "a19c26c1-3f22-4a6e-98ac-130cbe1d5484", "version": "0.1.0",
                          "name": "Test", "type": "graphical" if graphical else "console",
                          "runtimeApi": api}, "entry": "main.js", "files": []}
    for path, kind, data in [("main.js", "module", code), *extras]:
        data = data.encode() if isinstance(data, str) else data
        file = {"path": path, "kind": kind, "offset": len(payload), "length": len(data)}
        if kind == "module":
            file.update(source=path[:-3] + ".ts", lines=list(range(11, 12 + data.count(b"\n"))))
        index["files"].append(file)
        payload.extend(data)
    if mutate:
        mutate(index)
    text = json.dumps(index).encode()
    return struct.pack("<8sII", b"GULTAPP!", version, len(text)) + text + payload


def form(name, module, identity, bindings=(), *, children=(), components=()):
    return (name + ".form.json", "form", json.dumps({
        "format": 1, "id": identity, "name": name, "module": module,
        "size": [300, 200], "children": children, "components": components, "bindings": bindings,
    }))


def fixtures(out):
    canary = 'print("BAD INITIALIZER");'
    good = package('''import * as std from "std";
import {x} from "./deps/helper";
if (x !== 42 || scriptArgs[1] !== "two words" || scriptArgs[2] !== ""
    || !scriptArgs[0].endsWith("renamed") || std.in.getline() !== "stream"
    || Package.projectId !== "a19c26c1-3f22-4a6e-98ac-130cbe1d5484"
    || Package.resource("assets/test")[1] !== 255) throw Error("arguments");
print("console ✓");
std.err.puts("diagnostic\\n");
Application.exit(23);''',
                   extras=[("deps/helper.js", "module", "export const x = 42;"),
                           ("assets/test", "asset", b"\0\xff")])
    moved = package('''import * as std from "std";
std.in.getline();
if (std.open("on-disk", "rb")) throw Error("path still present");
print(Package.resource("saved")[0]);''', extras=[("saved", "asset", b"Q")])
    action_form = form(
        "Main", "main.ts", "main",
        bindings=[{"id": "bind", "source": "save", "event": "execute", "handler": "onSave"}],
        components=[{"id": "save", "name": "Save", "type": "Action", "properties": {}}],
        children=[{"id": "button", "name": "SaveButton", "type": "Button", "action": "save",
                   "bounds": [10, 10, 80, 24], "anchors": ["left", "top"], "tabIndex": 0,
                   "properties": {}}],
    )
    mark = package('''import * as std from "std";
export default class Main { onSave() {} }
const f = std.open("/home/user/opened", "w");
f.puts("opened"); f.close();''', graphical=True, extras=[action_form])
    first = form("First", "main.ts", "first")
    pair = 'import "./other";' + canary
    other = ("other.js", "module", "export const x = 1;")
    binding = {"id": "load", "source": "first", "event": "load", "handler": "onLoad"}
    items = {
        "sameid": package(pair, extras=[other, first, form("Second", "other.ts", "first")]),
        "projectid": package(canary, extras=[form("First", "main.ts",
                                                  "a19c26c1-3f22-4a6e-98ac-130cbe1d5484")]),
        "crossform": package(pair, extras=[other, first,
                                           form("Second", "other.ts", "second", [binding])]),
        "earlier": good, "on-disk": moved, "launch": mark,
        "release": package('import "./deps/error (1).js";',
                           extras=[("deps/error (1).js", "module", '\nthrow Error("mapped");')]),
        "future": package(canary, version=2), "api": package(canary, api=2),
        "short": good[:-1], "extra": good + b"X",
        "missing": package(canary + 'import "./missing.js";'),
        "escape": package(canary, extras=[("../x", "asset", b"1")]),
        "duplicate": package(canary, extras=[("main.js", "asset", b"x")]),
        "overlap": package(canary, extras=[("x", "asset", b"x")],
                           mutate=lambda i: i["files"][1].update(offset=0)),
        "badmap": package(canary, mutate=lambda i: i["files"][0].update(lines=[])),
        "badicon": package(canary, mutate=lambda i: i.update(icon="main.js")),
        "badentry": package(canary, mutate=lambda i: i.update(entry="missing.js")),
        "badsize": package(canary, mutate=lambda i: i["files"][0].update(length=2**63)),
        "badutf": package(b"\xff"),
        "reserved": package(canary, extras=[("gultall/ui.js", "module", canary)]),
        "badkey": package(canary).replace(b'"version"', b'"name"   '),
        "badindex": good[:12] + b"\xff" * 4 + good[16:],
        "unlinked": package(canary, extras=[("extra.js", "module", canary)]),
        "badform": package(canary, extras=[("test.form.json", "form",
                                            '{"format":1,"module":"missing.ts"}')]),
    }
    for name, data in items.items():
        path = out / name
        path.write_bytes(data)
        yield path

    script = out / "run-packages.sh"
    source = (Path(__file__).parents[2]
              / "tools/fixtures/interpreters/packages/run-packages.sh")
    script.write_text(source.read_text() + "".join(
        f"./{name} > got 2> failure && exit 22\n"
        "test -s got && exit 23\ntest -s failure || exit 24\n"
        for name in items if name not in {"earlier", "on-disk", "launch", "release", "future", "api"})
        + "echo 'Packages PASS'\n")
    yield script



def ui_fixture(out):
    path = out / "window-package"
    path.write_bytes(package('''import {Form, Button, Application} from "gultall/ui";
const form = new Form("Transferred application", 320, 200,
    [new Button(1, 20, 20, 140, 32, "Package")]);
new Application().run(form);
Application.updateDisplay();
globalThis.Application.timer(form.peer, 300, () => {
    if (!form.visible) throw Error("window was not shown");
    print("Package window PASS");
    form.close();
});''', graphical=True))
    return path
