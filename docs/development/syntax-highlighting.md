# TextMate highlighting in Editor

Editor detects C source and headers from `.c` and `.h`, JSON from
`.json` and `.jsonc`, Lua from `.lua`, Python from `.py`, JavaScript from
`.js` and `.mjs`, and TypeScript from `.ts` (including `.d.ts`). Detection
uses the final path component and ignores ASCII case. View → Highlight
offers Automatic, Plain Text and each supported language.
An override applies to the current document and survives Save As. Opening
another document or choosing New restores automatic detection. The status
line shows the active syntax or reports that syntax is unavailable.

The grammar files ship in `/usr/share/editor/grammars/` on the
read-only system volume. The third-party grammars and their license notices are
[recorded with the grammars](../../vendor/textmate-grammars/README.md).
The image installs those notices and the regex engine notice under
`/usr/share/licenses/`.

Gultall’s [TypeScript grammar](../../config/editor/grammars/TypeScript.tmLanguage.json)
adapts its bundled JavaScript grammar under the [Apache 2.0 license](../../LICENSE).
It recognizes declaration names, primitive types and capitalized identifiers
such as generic type parameters lexically. It does not resolve symbols or
invoke the TypeScript compiler.

## Engine and grammar compatibility

Editor reads the JSON representation of TextMate grammars from the VFS
and uses the same JSONC tree parser as its settings. Its tokenizer uses
[Oniguruma 6.9.10](../../vendor/oniguruma/README.md) for UTF-8 regular
expressions. The build uses Clang and the existing mlibc headers. The
regex engine is linked into the native Editor executable and uses
Gultall anonymous mappings for its fallible private allocations. The
port uses the existing native Editor entry and UI library, with no hosted
runtime, worker process, or additional runtime library.

The tokenizer supports ordered `patterns`, `match`, `begin` and `end`
contexts, `name` and `contentName`, scoped numbered and named captures,
`applyEndPatternLast`, top-level repository includes, and `$self` and
`$base`. It considers the earliest match and resolves ties by grammar
order, with the current context's end first by default. The regex engine
sees each physical line with a trailing newline, including the last line
of a document. Contexts carry across lines. Scope prefixes map to the
existing dark canvas palette. Selected text uses the existing foreground
color, and the caret keeps its existing color.

An end pattern can contain one reference to a numbered group from its begin
match, using `\1` through `\9`. The tokenizer substitutes the captured text as a
literal and caches the compiled end expression for that grammar instance.
Cached line states carry the resolved pattern so Lua long strings and
comments close only on the matching number of equals signs.

This version omits external scope includes, injections, nested repositories,
capture retokenization, and dynamic scope names. It rejects `while` rules.
For example, the bundled C grammar's platform-specific external includes
provide no extra scopes. Filename detection and the View override are
independent of grammar-declared file types.

## Work and error handling

The Editor event thread owns each compiled grammar, its search region,
and the cache of per-line continuation states and color runs. An edit or
Undo drops cache entries from the modified line onward. Untouched
preceding lines retain their cache. Tokenization advances to the visible
region in slices capped at 64 lines and checked against a 2 ms deadline
between lines. Editor services input between slices and paints unready
rows in the regular foreground color. Rendering looks up colors in
completed runs using byte offsets in the gap buffer. UTF-8 characters,
grapheme navigation, and tab widths keep their original document and
display semantics.

Grammar input is limited to 128 KiB and 512 rule slots, with bounded
include expansion and a 32-context stack. Highlighting accepts up to
4096 source bytes per physical line and uses bounded regex retries,
search attempts, and match stack use. It also checks a per-line deadline
while matching. If a grammar fails to load or tokenize, or cache growth
fails, Editor releases the grammar and cache and falls back to Plain Text
for the document. The embedded engine preserves ownership of the search
region's capture arrays on allocation failure so discarding the grammar
releases their storage. Editing, Undo, and save still work. The View menu can
retry a grammar after the condition is corrected. These budgets limit
syntax work and leave document size and line length governed by the
existing editor buffer.
