import * as std from "std";
const replies = std.loadFile("replies.jsonl").trim().split("\n").map(s => JSON.parse(s));
if (replies.length !== 4 || replies.some((reply, i) => reply.id !== i + 1))
    throw Error("lost replies");
// A new process sees the disk snapshot again. Simulate catching up on
// replies after the UI has already sent the edit.
const [old, edit, stale, current] = replies;
if (old.diagnostics[0]?.code !== 2322 || old.revision !== 0 || edit.revision !== 1 ||
    !stale.error?.includes("stale revision") || current.revision !== 1 ||
    current.diagnostics.length) throw Error(JSON.stringify(replies));
