// Evaluated once by rad-runner before loading application modules. 'read'
// is a private, counted view of the executable admitted by the kernel.
((index, read, development) => {
    "use strict";
    function require(ok, reason) {
        if (!ok) throw new Error("invalid package: " + reason);
    }
    function json(text) {
        const result = JSON.parse(text);
        // JSON.parse accepts duplicate keys. With syntax already checked,
        // a quoted token followed by a colon is always an object key.
        const objects = [];
        for (const [token, quoted] of text.matchAll(/("(?:[^"\\]|\\.)*")(?:\s*:)?|[{}]/gs)) {
            if (token === "{") objects.push(new Set());
            else if (token === "}") objects.pop();
            else if (token.endsWith(":")) {
                const key = JSON.parse(quoted);
                const seen = objects.at(-1);
                require(!seen.has(key), "duplicate key " + key);
                seen.add(key);
            }
        }
        return result;
    }
    function path(value) {
        require(typeof value === "string" && !/[\\:\x00-\x1f\x7f\ud800-\udfff]/u.test(value)
            && value.split("/").every(s => s && s !== "." && s !== ".."), "invalid path");
    }
    const {manifest, entry, files, icon} = json(index);
    require(manifest && typeof manifest === "object", "missing manifest");
    const {id, name, version, type, runtimeApi} = manifest;
    require(/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(id) && typeof id === "string"
        && typeof name === "string" && name && typeof version === "string" && version
        && (type === "console" || type === "graphical"), "manifest");
    require(runtimeApi === 1, "requires runtime API " + runtimeApi + ", available 1");
    require(Array.isArray(files) && files.length, "file table");
    const byPath = new Map();
    for (const file of files) {
        path(file.path);
        require(!byPath.has(file.path), "duplicate path " + file.path);
        byPath.set(file.path, file);
        require(["module", "form", "asset", "icon", "source"].includes(file.kind), "file kind");
        require(Number.isSafeInteger(file.offset) && file.offset >= 0
            && Number.isSafeInteger(file.length) && file.length >= 0
            && file.offset + file.length <= 64 * 1024 * 1024, "range");
    }
    let end = 0;
    for (const file of files.sort((a,b) => a.offset - b.offset || a.length - b.length)) {
        require(file.offset === end, "gap or overlap");
        end += file.length;
    }
    require(read(end, 0) === true, "payload length");
    require(byPath.get(entry)?.kind === "module", "entry");
    if (icon !== undefined) require(byPath.get(icon)?.kind === "icon", "icon");
    const modules = Object.create(null);
    const resources = new Map();
    const sources = new Set();
    const designs = [];
    for (const file of files) {
        const {path: key, kind, offset, length, source, lines} = file;
        if (kind === "asset" || kind === "icon") {
            resources.set(key, {offset, length});
            continue;
        }
        const bytes = read(offset, length, true);
        if (kind === "module") {
            require(key.endsWith(".js") && !key.startsWith("gultall/"), "reserved module " + key);
            path(source);
            require(Array.isArray(lines) && lines.every(n => Number.isSafeInteger(n) && n > 0)
                && lines.length === bytes.split(/\r\n?|\n|\u2028|\u2029/).length, "line map " + key);
            modules[key] = bytes;
            sources.add(source);
        } else if (kind === "form") {
            designs.push([key, json(bytes)]);
            resources.set(key, {offset, length});
        } else if (kind === "source") {
            file.lineCount = bytes.split(/\r\n?|\n|\u2028|\u2029/).length;
        }
    }
    const debug = files.some(f => f.kind === "source");
    for (const file of files) {
        if (file.kind === "source") require(sources.has(file.path), "unreferenced source");
        if (debug && file.kind === "module") {
            const snapshot = byPath.get(file.source);
            require(snapshot?.kind === "source" && file.lines.every(n => n <= snapshot.lineCount),
                "source snapshot " + file.source);
        }
    }
    const ids = new Set([id]);
    for (const [key, form] of designs) {
        path(form.module);
        require(form.format === 1 && sources.has(key.slice(0, key.lastIndexOf("/") + 1) + form.module),
            "form module " + key);
        const peers = new Set();
        function add(id) {
            require(typeof id === "string" && id && !ids.has(id), "form id " + key);
            ids.add(id);
        }
        function peer(id) {
            add(id);
            peers.add(id);
        }
        peer(form.id);
        const actions = new Set();
        for (const item of form.components ?? []) {
            peer(item.id);
            if (item.type === "Action") actions.add(item.id);
        }
        const queue = [...form.children];
        for (const child of queue) {
            peer(child.id);
            if (child.action !== undefined) require(actions.has(child.action), "action reference");
            for (const nested of child.children ?? []) queue.push(nested);
        }
        for (const binding of form.bindings) {
            add(binding.id);
            require(peers.has(binding.source) && typeof binding.event === "string" && binding.event
                && typeof binding.handler === "string" && binding.handler, "binding");
        }
    }
    Object.defineProperty(globalThis, "Package", {value: Object.freeze({
        projectId: id, ...(development && {development:true}),
        resource(key) {
            const data = resources.get(key);
            if (!data) throw new ReferenceError("missing resource " + key);
            return new Uint8Array(read(data.offset, data.length, false));
        }
    })});
    return {entry, modules, count: Object.keys(modules).length,
        diagnose(error) {
            const stack = String(error?.stack ?? "");
            return String(error) + "\n" + stack.replace(/ at ([^\n:]+):(\d+)(?::\d+)?(\)?)/g,
                (original, frame, line, close) => {
                    // QuickJS prints either path:line or function (path:line).
                    // Parentheses inside the path belong to the module name.
                    const start = close ? frame.indexOf("(") + 1 : 0;
                    const file = byPath.get(frame.slice(start));
                    const mapped = file?.lines?.[line - 1];
                    if (!mapped) return original;
                    return " at " + frame.slice(0, start) + file.source + ":" + mapped + close;
                });
        }
    };
})
