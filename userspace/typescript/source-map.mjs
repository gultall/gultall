// Decode a TypeScript v3 map beside its emitted module. Coordinates are
// zero-based UTF-16 units. A segment with no source starts an unmapped range.
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decode(segment) {
    const fields = [];
    let value = 0, scale = 1;
    for (const char of segment) {
        const digit = alphabet.indexOf(char);
        if (digit < 0 || scale > 2 ** 30) throw Error("invalid map digit");
        value += (digit % 32) * scale;
        if (digit >= 32) {
            scale *= 32;
        } else {
            fields.push((value % 2 ? -1 : 1) * Math.floor(value / 2));
            value = 0;
            scale = 1;
        }
    }
    if (scale !== 1 || ![1, 4, 5].includes(fields.length)) throw Error("invalid map segment");
    return fields;
}

export function originalPosition(map, line, column) {
    if (map.version !== 3 || map.sourceRoot) throw Error("unsupported source map");
    const rows = map.mappings.split(";");
    if (!Number.isSafeInteger(line) || !Number.isSafeInteger(column) ||
        line < 0 || line >= rows.length || column < 0) return undefined;
    let file = 0, sourceLine = 0, sourceColumn = 0, match;
    for (let row = 0; row <= line; ++row) {
        if (!rows[row]) continue;
        let generated = 0;
        for (const segment of rows[row].split(",")) {
            const [delta, path, y, x] = decode(segment);
            generated += delta;
            if (row === line && generated > column) break;
            if (path === undefined) {
                match = undefined;
                continue;
            }
            file += path;
            sourceLine += y;
            sourceColumn += x;
            if (file < 0 || file >= map.sources.length || sourceLine < 0 || sourceColumn < 0)
                throw Error("invalid source location");
            if (row === line) match = {path: map.sources[file], line: sourceLine, column: sourceColumn};
        }
    }
    return match;
}
