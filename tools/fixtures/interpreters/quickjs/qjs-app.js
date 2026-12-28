import * as std from "std";
import { answer } from "./qjs-app-import.js";
function check(ok) { if (!ok) throw Error("application check failed"); }
check(scriptArgs[1] === "two words" && std.in.getline() === "stream" && answer === 42);
const app = Application;
const full = app.peer({});
for (let i = 0; i < 256; ++i)
    app.timer(full, 0, () => { throw Error("cancelled timer ran"); });
try {
    app.timer(full, 0, () => {});
    throw Error("timer limit missing");
} catch (error) { check(error instanceof RangeError); }
app.dispose(full);
const dead = app.peer({});
const stale = () => { throw Error("disposed callback"); };
app.timer(dead, 0, stale);
app.readText(dead, "qjs-app.js", stale);
check(app.dispose(dead) && !app.dispose(dead));
const receiver = {};
const live = app.peer(receiver);
check(dead !== live);
const task = app.timer(live, new Float64Array([0])[0], stale);
check(app.cancel(task) && !app.cancel(task));
let jobs = 0, fired = false;
function job() {
    if (++jobs < 4096) Promise.resolve().then(job);
}
job();
app.timer(live, 0, function () {
    check(this === receiver && jobs < 4096);
    fired = true;
});
const read = await new Promise(resolve => app.readText(live, "qjs-app.js",
    async function (error, text) {
        await Promise.resolve();
        check(!error && this === receiver && text.startsWith("import"));
        resolve(text);
    }));
check(fired && read.includes("disposed callback"));
await new Promise(resolve => app.request(live, "https://invalid.example/", error => {
    check(error > 0);
    resolve();
}));
await new Promise(resolve => app.readText(live, "qjs-app-absent", error => {
    check(error > 0);
    resolve();
}));
await new Promise(resolve => app.timer(live, 10, resolve));
app.timer(live, 60000, stale);
print("application OK");
app.exit(23);
