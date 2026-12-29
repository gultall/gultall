// JSON.parse alone loses both duplicate keys and their source positions.
// Keep an offset per JSON pointer until graph validation completes.
export interface Diagnostic {
    path: string;
    line: number;
    column: number;
    offset: number;
    message: string;
}

export function childPointer(pointer: string, key: string): string {
    return pointer + "/" + key.replaceAll("~", "~0").replaceAll("/", "~1");
}

// Compare decimal values before and after a JSON round trip. Ignore
// harmless spelling changes such as 1.20e2 becoming 120.
function decimal(token: string): string {
    const [mantissa, exponent = "0"] = token.split(/[eE]/);
    const point = mantissa.indexOf(".");
    const fraction = point < 0 ? 0 : mantissa.length - point - 1;
    const digits = mantissa.replace(".", "").replace(/^-?0*/, "");
    if (!digits) return "0";
    let end = digits.length;
    while (digits[end - 1] === "0") end--;
    const scale = Number(exponent) - fraction + (digits.length - end);
    return (token.startsWith("-") ? "-" : "") + digits.slice(0, end) + "e" + scale;
}

export class Source {
    private offsets = new Map<string, number>();
    constructor(readonly path: string, private text: string) {}

    fail(pointer: string, message: string, offset = this.offsets.get(pointer)): never {
        while (offset === undefined && pointer) {
            pointer = pointer.slice(0, pointer.lastIndexOf("/"));
            offset = this.offsets.get(pointer);
        }
        offset ??= 0;
        const lines = this.text.slice(0, offset).split(/\r\n?|\n/);
        throw new Invalid({path: this.path, line: lines.length - 1,
            column: lines.at(-1)!.length, offset, message});
    }

    parse(): unknown {
        let pos = 0;
        const token = /"(?:[^"\\\x00-\x1f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y;
        const space = () => {
            while (pos < this.text.length && " \r\n\t".includes(this.text[pos])) pos++;
        };
        const take = (c: string) => {
            space();
            if (this.text[pos] !== c) return false;
            pos++;
            return true;
        };
        const syntax = (): never => this.fail("", "invalid JSON", pos);
        const scalar = () => {
            token.lastIndex = pos;
            const match = token.exec(this.text) ?? syntax();
            pos = token.lastIndex;
            const value: unknown = JSON.parse(match[0]);
            if (typeof value === "number") {
                const raw = match[0], saved = String(value);
                if (!Number.isFinite(value) || (raw !== saved && decimal(raw) !== decimal(saved)))
                    this.fail("", "JSON number loses precision on save. Use a string for large IDs.", match.index);
            }
            return value;
        };
        const value = (pointer: string, depth: number): unknown => {
            space();
            this.offsets.set(pointer, pos);
            // Bound recursive parsing and subsequent designer tree walks.
            if (depth > 128) this.fail(pointer, "JSON nesting exceeds 128");
            if (take("{")) {
                const obj: Record<string, unknown> = Object.create(null);
                if (!take("}")) {
                    do {
                        space();
                        const start = pos;
                        const key = scalar();
                        if (typeof key !== "string" || !take(":")) return syntax();
                        if (Object.hasOwn(obj, key)) this.fail(pointer, "duplicate key " + key, start);
                        obj[key] = value(childPointer(pointer, key), depth + 1);
                    } while (take(","));
                    if (!take("}")) syntax();
                }
                return obj;
            }
            if (take("[")) {
                const items: unknown[] = [];
                if (!take("]")) {
                    do {
                        items.push(value(pointer + "/" + items.length, depth + 1));
                    } while (take(","));
                    if (!take("]")) syntax();
                }
                return items;
            }
            return scalar();
        };
        const result = value("", 0);
        space();
        if (pos !== this.text.length) syntax();
        return result;
    }
}

export class Invalid extends Error {
    constructor(readonly diagnostic: Diagnostic) { super(diagnostic.message); }
}
