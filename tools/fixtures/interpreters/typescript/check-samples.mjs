import * as std from "std";

const [start, cold, edit, incremental] = JSON.parse(std.loadFile("samples.json")).map(report => {
    const rows = report.processes.filter(p => p.name === "qjs");
    if (rows.length !== 1 || !rows[0].resident_bytes)
        throw Error("expected exactly one running qjs process");
    return rows[0];
});
if (start.pid !== incremental.pid) throw Error("compiler restarted");
print("67 inputs, 2048 additional exports, cold ms", (cold.sampled_at_ns - start.sampled_at_ns) / 1e6,
      "edit/recheck ms", (incremental.sampled_at_ns - edit.sampled_at_ns) / 1e6,
      "resident bytes after recheck", incremental.resident_bytes);
