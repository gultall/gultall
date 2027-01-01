// Only imported by debug emits. Each runner owns one private pair of pipes.
// This module and Immediate execute with exactly the application's authority.
const host = globalThis.__gultallDebugger;
if (!host) throw Error("debug build requires qjs --debug");
delete globalThis.__gultallDebugger;

const lines = new Map(), breaks = new Set();
let current, step, paused = false, sequence = 0, activation = 0, remaining = 65536;

function send(event, data) {
    host.send(JSON.stringify({event, ...data}));
}

function show(value) {
    try { return String(value).slice(0, 2048); }
    catch { return "<cannot display>"; }
}

function output(...args) {
    if (!remaining) return;
    let text = "";
    for (const arg of args) {
        if (text.length >= 2048) break;
        text += (text ? " " : "") + show(arg);
    }
    text = (text + "\n").slice(0, Math.min(2048, remaining));
    remaining -= text.length;
    send("output", {text});
    if (!remaining) send("truncated");
}
globalThis.print = console.log = output;

function command(line, site) {
    const request = JSON.parse(line);
    const {op, stop, path, line: number, expression} = request;
    if (op === "break" || op === "clear") {
        if (typeof path !== "string" || !Number.isSafeInteger(number) || number < 0)
            throw Error("invalid location");
        const key = path + ":" + number;
        if (op === "clear") breaks.delete(key);
        else if (lines.has(path) && !lines.get(path).has(number)) {
            send("unmapped", {path, line: number});
            return;
        } else breaks.add(key);
        send(op, {path, line: number});
    } else if (op === "pause" && !paused) {
        step = {op};
    } else if (!paused || stop !== sequence) {
        throw Error("expected current stop");
    } else if (op === "eval" && site && typeof expression === "string") {
        send("result", {stop, value: show(site.evaluate(expression))});
    } else if (op === "continue" || (site && ["into", "over", "out"].includes(op))) {
        step = op === "continue" ? undefined : {op, frame: op === "out" ?
            site.frame.caller : site.frame};
        return true;
    } else throw Error("invalid debugger command");
    return false;
}

function receive(site) {
    // A flood of changes must still leave time to run the next statement.
    for (let i = 0; paused || i < 8; i++) {
        const line = host.read(paused);
        if (line === undefined) return;
        try {
            if (command(line, site)) return;
        } catch (error) {
            send("error", {stop: paused ? sequence : null, message: show(error)});
        }
    }
}

function stop(reason, site, error) {
    paused = true;
    send("stopped", {reason, stop: ++sequence, frame: site?.frame.id,
        ...site?.location, message: arguments.length > 2 ? show(error) : undefined});
    receive(site);
    paused = false;
    host.capture(site);
}

export function enter(async, path, locations) {
    if (path !== undefined) {
        const mapped = new Set(locations);
        lines.set(path, mapped);
        for (const key of breaks) {
            if (!key.startsWith(path + ":")) continue;
            const line = Number(key.slice(path.length + 1));
            if (!mapped.has(line)) {
                breaks.delete(key);
                send("unmapped", {path, line});
            }
        }
    }
    const frame = {id: ++activation, caller: current, parent: current,
        async: async || (!current && !path && host.job())};
    current = frame;
    return frame;
}

export function suspend(frame, value) {
    current = frame.parent;
    frame.parent = undefined;
    frame.suspended = true;
    if (!paused) host.capture(current?.site);
    return value;
}

export function resume(frame, value) {
    // A synchronous generator may be resumed by a different caller each
    // time. Rejected awaits and iterator.throw/return skip the resume call.
    if (frame.suspended) {
        frame.suspended = false;
        if (!frame.async) frame.caller = frame.parent = current;
    }
    current = frame;
    if (!paused) host.capture(frame.site);
    return value;
}

export function leave(frame) {
    if (frame.suspended) resume(frame);
    current = frame.parent;
    if (!paused && current && !frame.async && frame.failure)
        current.failure = frame.failure;
    if (step?.frame === frame) step.frame = frame.caller;
    if (!paused) host.capture(frame.failure ?? current?.site);
}

export function point(frame, location, handled, evaluate, entry = false) {
    if (frame.suspended) resume(frame);
    current = frame;
    frame.failure = undefined;
    if (paused) return;
    const site = frame.site = {frame, location, handled, evaluate};
    host.capture(site);
    receive();
    if (breaks.has(location.path + ":" + location.line)) stop("breakpoint", site);
    else if (!entry && step && (step.op === "into" || step.op === "pause" || step.frame === frame))
        stop(step.op, site);
}

// A finally block can return, break or throw a replacement exception.
// Only restore the original propagation record if cleanup falls through.
export function cleanup(frame) {
    if (frame.suspended) resume(frame);
    const pending = frame.failure;
    frame.failure = undefined;
    return pending;
}

export function cleaned(frame, pending) {
    frame.failure = pending;
}

// Pass the record to the next guard only as each frame actually unwinds.
// An async boundary hands off to the runner's per-promise rejection tracker.
export function failure(frame, error) {
    if (frame.suspended) resume(frame);
    current = frame;
    if (paused) return;
    if (frame.failure && Object.is(frame.failure.error, error)) {
        host.capture(frame.failure);
        return;
    }
    frame.failure = undefined;
    for (let f = frame; f; f = f.parent) {
        if (f.site?.handled) return;
        if (f.async) {
            host.capture(frame.failure = {...frame.site, error});
            return;
        }
    }
    frame.failure = {...frame.site, error, reported: true};
    stop("exception", frame.failure, error);
}

// Attaching .then retires a pending rejection from QuickJS's tracker.
// Remember its scope by promise identity before that happens. For a
// missing handler, carry it through the ordinary thrower reaction, even
// when another .then has already been attached to the result.
const origins = new WeakMap();
const then = Promise.prototype.then;
const apply = Reflect.apply;
Promise.prototype.then = {
    then(fulfilled, rejected) {
        const origin = host.origin(this);
        if (origin) origins.set(this, origin);
        if (typeof rejected === "function") return apply(then, this, arguments);
        const forwarding = current?.site;
        const result = apply(then, this, [fulfilled, error => {
            const site = origins.get(this) ?? forwarding;
            if (site) origins.set(result, site);
            host.capture(site);
            throw error;
        }]);
        return result;
    },
}.then;

host.onFailure((site, error) => {
    if (site?.reported && Object.is(site.error, error)) return;
    stop("rejection", site, error);
});
stop("entry");
