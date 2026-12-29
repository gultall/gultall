//! Incremental syntax cache owned by the editor event thread. Rendering uses
//! only completed rows, and edits discard the affected suffix before repaint.

use super::grammar::{Grammar, State, Style};
use crate::{desktop::Result, editor_buffer::Buffer as Document, emoji_fs, storage::Buffer};
use gultall_syscall as p;

const GRAMMAR_BYTES: u64 = 128 * 1024;
const LINE_BYTES: usize = 4096;
const SLICE_LINES: usize = 64;
const SLICE_NS: u64 = 2_000_000;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(super) enum Language {
    #[default]
    Plain,
    C,
    Json,
    Lua,
    Python,
    JavaScript,
    TypeScript,
    Cpp,
    Rust,
    Assembly,
    Shell,
    Html,
    Css,
}

impl Language {
    fn from_path(path: &[u8]) -> Self {
        let name = path.rsplit(|&b| b == b'/').next().unwrap_or_default();
        let Some(dot) = name.iter().rposition(|&b| b == b'.') else {
            return Self::Plain;
        };
        let suffix = &name[dot + 1..];
        let extensions: &[(Self, &[&[u8]])] = &[
            (Self::C, &[b"c", b"h"]),
            (Self::Json, &[b"json", b"jsonc"]),
            (Self::Lua, &[b"lua"]),
            (Self::Python, &[b"py"]),
            (Self::JavaScript, &[b"js", b"mjs", b"cjs", b"jsx"]),
            (Self::TypeScript, &[b"ts", b"tsx"]),
            (Self::Cpp, &[b"cpp", b"cc", b"cxx", b"hpp", b"hh", b"hxx"]),
            (Self::Rust, &[b"rs"]),
            (Self::Assembly, &[b"s", b"asm"]),
            (Self::Shell, &[b"sh"]),
            (Self::Html, &[b"html", b"htm"]),
            (Self::Css, &[b"css"]),
        ];
        extensions
            .iter()
            .find_map(|(language, aliases)| {
                aliases
                    .iter()
                    .any(|ext| suffix.eq_ignore_ascii_case(ext))
                    .then_some(*language)
            })
            .unwrap_or_default()
    }

    fn asset(self) -> Option<&'static [u8]> {
        match self {
            Self::C => Some(b"/usr/share/editor/grammars/C.tmLanguage.json"),
            Self::Json => Some(b"/usr/share/editor/grammars/JSON.tmLanguage.json"),
            Self::Lua => Some(b"/usr/share/editor/grammars/Lua.tmLanguage.json"),
            Self::TypeScript => Some(b"/usr/share/editor/grammars/TypeScript.tmLanguage.json"),
            Self::JavaScript => Some(b"/usr/share/editor/grammars/JavaScript.tmLanguage.json"),
            Self::Python => Some(b"/usr/share/editor/grammars/Python.tmLanguage.json"),
            Self::Cpp => Some(b"/usr/share/editor/grammars/Cpp.tmLanguage.json"),
            Self::Rust => Some(b"/usr/share/editor/grammars/Rust.tmLanguage.json"),
            Self::Assembly => Some(b"/usr/share/editor/grammars/Assembly.tmLanguage.json"),
            Self::Shell => Some(b"/usr/share/editor/grammars/Shell.tmLanguage.json"),
            Self::Html => Some(b"/usr/share/editor/grammars/Html.tmLanguage.json"),
            Self::Css => Some(b"/usr/share/editor/grammars/Css.tmLanguage.json"),
            Self::Plain => None,
        }
    }

    pub(super) const fn label(self) -> &'static str {
        match self {
            Self::C => "C",
            Self::Json => "JSON",
            Self::Lua => "Lua",
            Self::JavaScript => "JavaScript",
            Self::TypeScript => "TypeScript",
            Self::Python => "Python",
            Self::Cpp => "C++",
            Self::Rust => "Rust",
            Self::Assembly => "Assembly",
            Self::Shell => "Shell",
            Self::Html => "HTML",
            Self::Css => "CSS",
            Self::Plain => "Plain Text",
        }
    }
}

#[derive(Clone, Copy)]
struct Run {
    start: u16,
    style: Style,
}

struct Line {
    next: usize,
    runs_end: usize,
    state: State,
}

#[derive(Default)]
pub(super) struct Syntax {
    pub(super) override_language: Option<Language>,
    language: Language,
    grammar: Option<Grammar>,
    failed: bool,
    retrying_line: bool,
    lines: Option<Buffer<Line>>,
    runs: Option<Buffer<Run>>,
}

impl Syntax {
    pub(super) fn select(&mut self, path: &[u8], requested: Option<Language>) {
        let language = requested.unwrap_or_else(|| Language::from_path(path));
        self.override_language = requested;
        self.language = language;
        self.grammar = None;
        self.failed = false;
        self.retrying_line = false;
        self.lines = None;
        self.runs = None;
    }

    pub(super) fn renamed(&mut self, path: &[u8]) {
        if self.override_language.is_none() && self.language != Language::from_path(path) {
            self.select(path, None);
        }
    }

    pub(super) fn label(&self) -> &'static str {
        if self.failed {
            "Plain Text (syntax unavailable)"
        } else {
            self.language.label()
        }
    }

    pub(super) fn color(&self, row: usize, offset: usize) -> Option<u32> {
        let lines = self.lines.as_ref()?;
        let end = lines.get(row)?.runs_end;
        let start = row
            .checked_sub(1)
            .map_or(0, |previous| lines[previous].runs_end);
        let runs = &self.runs.as_ref()?[start..end];
        let index = runs.partition_point(|run| usize::from(run.start) <= offset);
        runs.get(index.checked_sub(1)?)?.style.color()
    }

    pub(super) fn changed(&mut self, at: usize) {
        self.retrying_line = false;
        if let (Some(lines), Some(runs)) = (&mut self.lines, &mut self.runs) {
            let valid = lines.partition_point(|line| line.next <= at);
            let end = valid.checked_sub(1).map_or(0, |last| lines[last].runs_end);
            lines.truncate(valid);
            runs.truncate(end);
        }
    }

    fn load(&mut self) -> Result<()> {
        let path = self.language.asset().ok_or(-22)?;
        let file = emoji_fs::open(
            path,
            p::FS_REGULAR | p::FS_NOFOLLOW,
            p::FS_READ | p::FS_METADATA,
            None,
        )?;
        let bytes = emoji_fs::read_regular_bytes_limited(&file, GRAMMAR_BYTES)?;
        self.grammar = Some(Grammar::load(&bytes)?);
        Ok(())
    }

    /// Stop at the viewport bottom. The second result requests another
    /// interleaved slice after giving queued window input a chance to run.
    pub(super) fn update(&mut self, doc: &Document, top: usize, rows: usize) -> (bool, bool) {
        self.update_with(doc, top, rows, Grammar::line)
    }

    fn update_with(
        &mut self,
        doc: &Document,
        top: usize,
        rows: usize,
        tokenize: impl FnMut(&mut Grammar, &str, &mut State, &mut [Style]) -> Result<()>,
    ) -> (bool, bool) {
        if self.language == Language::Plain || self.failed || rows == 0 {
            return (false, false);
        }
        match self.advance(doc, top, (top + rows).min(doc.lines), tokenize) {
            Ok(result) => result,
            Err(_) => {
                self.failed = true;
                self.grammar = None;
                self.lines = None;
                self.runs = None;
                (true, false)
            }
        }
    }

    fn advance(
        &mut self,
        doc: &Document,
        top: usize,
        target: usize,
        mut tokenize: impl FnMut(&mut Grammar, &str, &mut State, &mut [Style]) -> Result<()>,
    ) -> Result<(bool, bool)> {
        if self.grammar.is_none() {
            self.load()?;
        }
        let grammar = self.grammar.as_mut().unwrap();
        let lines = self.lines.get_or_insert_with(Buffer::new);
        let runs = self.runs.get_or_insert_with(Buffer::new);
        let old = lines.len();
        #[cfg(not(test))]
        let deadline = p::monotonic_time().saturating_add(SLICE_NS);
        for _ in 0..SLICE_LINES {
            if lines.len() >= target {
                break;
            }
            let start = lines.last().map_or(0, |line| line.next);
            let mut state = lines.last().map_or_else(State::default, |line| line.state);

            // Never scan a document-sized line or ask the regex engine to
            // infer continuation from a truncated line. On overrun we fall
            // back to Plain Text and leave document data and history intact.
            let limit = doc.len().min(start + LINE_BYTES + 1);
            let mut text = [0; LINE_BYTES + 1];
            let mut length = 0;
            let mut terminated = false;
            for part in doc.range(start, limit) {
                let end = part.iter().position(|&b| b == b'\n');
                let bytes = &part[..end.unwrap_or(part.len())];
                text[length..length + bytes.len()].copy_from_slice(bytes);
                length += bytes.len();
                if end.is_some() {
                    terminated = true;
                    break;
                }
            }
            if length > LINE_BYTES {
                return Err(-27);
            }
            let next = start + length + 1;
            if terminated && length > 0 && text[length - 1] == b'\r' {
                length -= 1;
            }
            text[length] = b'\n';
            let line = core::str::from_utf8(&text[..=length]).map_err(|_| -84)?;
            let mut colors = [Style::Text; LINE_BYTES + 1];
            // Cold regex execution or preemption can consume the wall-clock
            // budget. Yield once before retrying this line from the last
            // committed state. Partial colors and state are local to this pass.
            match tokenize(grammar, line, &mut state, &mut colors[..=length]) {
                Err(-110) if !self.retrying_line => {
                    self.retrying_line = true;
                    break;
                }
                result => result?,
            }
            self.retrying_line = false;

            let mut previous = Style::Text;
            for (column, &style) in colors[..length].iter().enumerate() {
                if style != previous {
                    runs.reserve_additional(1)?;
                    runs.push(Run {
                        start: column as u16,
                        style,
                    });
                    previous = style;
                }
            }
            lines.reserve_additional(1)?;
            lines.push(Line {
                next,
                runs_end: runs.len(),
                state,
            });
            #[cfg(not(test))]
            if p::monotonic_time() >= deadline {
                break;
            }
        }
        Ok((lines.len() > old.max(top), lines.len() < target))
    }
}

#[cfg(test)]
#[test]
fn bundled_grammars_retokenize_and_fall_back() {
    const C: &[u8] = include_bytes!("../../../vendor/textmate-grammars/C.tmLanguage.json");
    const JSON: &[u8] = include_bytes!("../../../vendor/textmate-grammars/JSON.tmLanguage.json");
    let mut doc = Document::new().unwrap();
    doc.replace(
        0,
        0,
        "int n = 42;\r\n/* opened\nreturn \"é\";\n*/\nreturn 0;\n",
    )
    .unwrap();
    let mut syntax = Syntax {
        language: Language::C,
        grammar: Some(Grammar::load(C).unwrap()),
        ..Syntax::default()
    };
    assert_eq!(Language::from_path(b"/home/a.b/Source.H"), Language::C);
    assert_eq!(Language::from_path(b"/home/a.json/plain"), Language::Plain);
    assert_eq!(syntax.update(&doc, 0, 8), (true, false));
    assert_eq!(syntax.color(0, 0), Style::Keyword.color());
    assert_eq!(syntax.color(0, 8), Style::Number.color());
    assert_eq!(syntax.color(2, 0), Style::Comment.color());
    assert_eq!(syntax.color(4, 0), Style::Keyword.color());
    let delimiter = "int n = 42;\r\n".len();
    doc.replace(delimiter, delimiter + 2, "  ").unwrap();
    syntax.changed(delimiter);
    assert_eq!(syntax.lines.as_ref().unwrap().len(), 1);
    assert_eq!(syntax.color(2, 0), None);
    assert_eq!(syntax.update(&doc, 0, 8), (true, false));
    assert_eq!(syntax.color(2, 0), Style::Keyword.color());
    assert_eq!(syntax.color(2, 8), Style::String.color());

    let mut doc = Document::new().unwrap();
    doc.replace(
        0,
        0,
        "{\n  \"name\": \"a\\t\", /*\n  true\n  */ \"active\": true\n}\n",
    )
    .unwrap();
    syntax.select(b"/project/options.JSONC", None);
    syntax.grammar = Some(Grammar::load(JSON).unwrap());
    assert_eq!(syntax.update(&doc, 0, 8), (true, false));
    assert_eq!(syntax.color(1, 3), Style::Name.color());
    assert_eq!(syntax.color(1, 13), Style::Escape.color());
    assert_eq!(syntax.color(2, 2), Style::Comment.color());
    assert_eq!(syntax.color(3, 15), Style::Number.color());
    syntax.select(b"a.jsonc", Some(Language::Plain));
    syntax.renamed(b"a.c");
    assert_eq!(syntax.update(&doc, 0, 8), (false, false));
    assert_eq!(syntax.label(), "Plain Text");

    const LUA: &[u8] = include_bytes!("../../../vendor/textmate-grammars/Lua.tmLanguage.json");
    let mut doc = Document::new().unwrap();
    let lua = "--[=[\nlocal hidden = 42\n]] still a comment\n]=]\nlocal text = [==[\n]=] still a string\n]==]\nprint(42)\n";
    doc.replace(0, 0, lua).unwrap();
    syntax.select(b"/project/script.LUA", None);
    syntax.grammar = Some(Grammar::load(LUA).unwrap());
    assert_eq!(syntax.label(), "Lua");
    assert_eq!(syntax.update(&doc, 0, 16), (true, false));
    assert_eq!(syntax.color(1, 0), Style::Comment.color());
    assert_eq!(syntax.color(2, 3), Style::Comment.color());
    assert_eq!(syntax.color(4, 0), Style::Keyword.color());
    assert_eq!(syntax.color(5, 4), Style::String.color());
    assert_eq!(syntax.color(7, 6), Style::Number.color());
    doc.replace(3, 4, "").unwrap();
    syntax.changed(3);
    assert_eq!(syntax.update(&doc, 0, 16), (true, false));
    assert_eq!(syntax.color(1, 0), Style::Comment.color());
    assert_ne!(syntax.color(2, 3), Style::Comment.color());

    assert!(Grammar::load(br#"{"scopeName":"source.broken","patterns":[{"match":"("}]}"#).is_err());
    syntax.select(b"a.c", None);
    // Isolate the line-length limit from a bundled grammar's regex budget.
    syntax.grammar = Some(
        Grammar::load(
            br#"{"scopeName":"source.test","patterns":[
        {"match":"^//","name":"comment.line"},
        {"match":"^int","name":"keyword"}
    ]}"#,
        )
        .unwrap(),
    );
    let boundary = "//".to_owned() + &"x".repeat(LINE_BYTES - 2) + "\nint x;";
    doc.replace(0, doc.len(), &boundary).unwrap();
    assert_eq!(syntax.update(&doc, 0, 8), (true, false));
    assert_eq!(syntax.color(1, 0), Style::Keyword.color());

    let long = "x".repeat(LINE_BYTES + 1);
    doc.replace(0, doc.len(), &long).unwrap();
    syntax.changed(0);
    assert_eq!(syntax.update(&doc, 0, 8), (true, false));
    assert_eq!(syntax.label(), "Plain Text (syntax unavailable)");
    doc.replace(0, 1, "y").unwrap();
    assert_eq!(doc.byte(0), Some(b'y'));
}

#[cfg(test)]
#[test]
fn script_grammars_track_multiline_state() {
    const PY: &[u8] = include_bytes!("../../../config/editor/grammars/Python.tmLanguage.json");
    const JS: &[u8] = include_bytes!("../../../config/editor/grammars/JavaScript.tmLanguage.json");
    for (path, rules, source, label) in [
        (
            "a.PY",
            PY,
            "def run():\n  '''hi\n42'''\n  return 42 # test\n",
            "Python",
        ),
        (
            "a.js",
            JS,
            "function run(){\n  `hi\n42`\n  return 42 // test\n}",
            "JavaScript",
        ),
        (
            "a.MJS",
            JS,
            "export function run(){\n  `hi\n42`\n  return 42 // test\n}",
            "JavaScript",
        ),
    ] {
        let mut doc = Document::new().unwrap();
        doc.replace(0, 0, source).unwrap();
        let mut syntax = Syntax::default();
        syntax.select(path.as_bytes(), None);
        syntax.grammar = Some(Grammar::load(rules).unwrap());
        assert_eq!(syntax.label(), label);
        assert_eq!(syntax.update(&doc, 0, 10), (true, false));
        assert_eq!(syntax.color(0, 0), Style::Keyword.color());
        assert_eq!(syntax.color(2, 0), Style::String.color());
        assert_eq!(syntax.color(3, 2), Style::Keyword.color());
        assert_eq!(syntax.color(3, 9), Style::Number.color());
        assert_eq!(syntax.color(3, 13), Style::Comment.color());
    }
}

#[cfg(test)]
#[test]
fn typescript_detection_overrides_and_incremental_edits() {
    const TS: &[u8] = include_bytes!("../../../config/editor/grammars/TypeScript.tmLanguage.json");
    let source = "interface Box<T> { value: T }\n/*\ntype Name = Box<string>;\n*/\nconst n: number = 42;\nconst é = 'ok';\n";
    let mut doc = Document::new().unwrap();
    doc.replace(0, 0, source).unwrap();
    let mut syntax = Syntax::default();

    syntax.select(b"", Some(Language::TypeScript));
    syntax.renamed(b"new.txt");
    assert_eq!(syntax.label(), "TypeScript");
    syntax.select(b"new.txt", None);
    assert_eq!(syntax.label(), "Plain Text");
    syntax.renamed(b"/a.b/new.ts");
    assert_eq!(syntax.label(), "TypeScript");
    syntax.select(b"new.ts", Some(Language::Plain));
    assert_eq!(syntax.update(&doc, 0, 6), (false, false));
    syntax.select(b"new.D.TS", None);
    assert_eq!(syntax.label(), "TypeScript");
    assert_eq!(Language::from_path(b"new.ts.bak"), Language::Plain);
    assert_eq!(Language::from_path(b"a.ts/file.js"), Language::JavaScript);

    syntax.grammar = Some(Grammar::load(TS).unwrap());
    assert_eq!(syntax.update(&doc, 0, 6), (true, false));
    assert_eq!(syntax.color(0, 0), Style::Keyword.color());
    assert_eq!(syntax.color(0, 10), Style::Name.color());
    assert_eq!(syntax.color(0, 14), Style::Name.color());
    assert_eq!(syntax.color(2, 0), Style::Comment.color());
    assert_eq!(syntax.color(4, 9), Style::Name.color());
    assert_eq!(syntax.color(4, 18), Style::Number.color());
    assert_eq!(syntax.color(5, "const é = ".len()), Style::String.color());
    let start = source.find("/*").unwrap();
    doc.replace(start, start + 2, "").unwrap();
    syntax.changed(start);
    assert_eq!(syntax.update(&doc, 0, 6), (true, false));
    assert_eq!(syntax.color(2, 0), Style::Keyword.color());
    assert_eq!(syntax.color(2, 5), Style::Name.color());
    assert_eq!(syntax.color(2, 16), Style::Name.color());
    syntax.renamed(b"file.mjs");
    assert_eq!(syntax.label(), "JavaScript");
    assert_eq!(syntax.color(2, 0), None);
}

#[cfg(test)]
#[test]
fn source_and_web_grammars_color_tokens_by_extension() {
    for (extensions, language, source, checks) in [
        (
            "cpp cc cxx hpp hh hxx",
            Language::Cpp,
            "template<class T>\n/*\n42 */ return 7;",
            &[
                (0, 0, Style::Keyword),
                (2, 0, Style::Comment),
                (2, 6, Style::Keyword),
                (2, 13, Style::Number),
            ][..],
        ),
        (
            "rs",
            Language::Rust,
            "fn main() { /* outer /* inner */\nend */ let s = r#\"abc\"#; }",
            &[
                (0, 0, Style::Keyword),
                (1, 0, Style::Comment),
                (1, 7, Style::Keyword),
                (1, 18, Style::String),
            ],
        ),
        (
            "s asm",
            Language::Assembly,
            "start:\n  mov eax, 42 ; value",
            &[
                (0, 0, Style::Name),
                (1, 2, Style::Keyword),
                (1, 6, Style::Name),
                (1, 11, Style::Number),
                (1, 14, Style::Comment),
            ],
        ),
        (
            "sh",
            Language::Shell,
            "if true\nthen echo \"$var\" # ok",
            &[
                (0, 0, Style::Keyword),
                (1, 11, Style::Name),
                (1, 17, Style::Comment),
            ],
        ),
        (
            "html htm",
            Language::Html,
            "<!--\ncomment -->\n<a href=\"url\">",
            &[
                (1, 0, Style::Comment),
                (2, 1, Style::Name),
                (2, 3, Style::Keyword),
                (2, 9, Style::String),
            ],
        ),
        (
            "css",
            Language::Css,
            ".card {\n color: #fff; }",
            &[
                (0, 0, Style::Name),
                (1, 1, Style::Keyword),
                (1, 8, Style::Number),
            ],
        ),
        (
            "cjs",
            Language::JavaScript,
            "const x = 42",
            &[(0, 0, Style::Keyword), (0, 10, Style::Number)],
        ),
        (
            "jsx",
            Language::JavaScript,
            "return <div>ok</div>",
            &[
                (0, 0, Style::Keyword),
                (0, 8, Style::Name),
                (0, 16, Style::Name),
            ],
        ),
        (
            "tsx",
            Language::TypeScript,
            "const x: number = 1;\nreturn <div />",
            &[(0, 9, Style::Name), (1, 8, Style::Name)],
        ),
    ] {
        for ext in extensions.split_whitespace() {
            let path = format!("example.{}", ext.to_ascii_uppercase());
            assert_eq!(Language::from_path(path.as_bytes()), language);
        }
        let asset = core::str::from_utf8(language.asset().unwrap()).unwrap();
        let filename = asset.strip_prefix("/usr/share/editor/grammars/").unwrap();
        let rules = std::fs::read(format!("config/editor/grammars/{filename}")).unwrap();
        let mut doc = Document::new().unwrap();
        doc.replace(0, 0, source).unwrap();
        let mut syntax = Syntax::default();
        syntax.select(b"", Some(language));
        syntax.grammar = Some(Grammar::load(&rules).unwrap());
        assert_eq!(syntax.update(&doc, 0, 10), (true, false));
        for &(row, column, style) in checks {
            assert_eq!(
                syntax.color(row, column),
                style.color(),
                "{language:?} {row}:{column}"
            );
        }
    }
}

#[cfg(test)]
#[test]
fn c_include_and_function_body_retain_highlighting() {
    let mut doc = Document::new().unwrap();
    doc.replace(0, 0, "#include <stdio.h>\n/* Toggle this delimiter\nint hidden = 42;\n*/\nint main(void) {\n    puts(\"M46e native build\");\n    return 0;\n}\n").unwrap();
    let mut syntax = Syntax {
        language: Language::C,
        grammar: Some(
            Grammar::load(include_bytes!(
                "../../../vendor/textmate-grammars/C.tmLanguage.json"
            ))
            .unwrap(),
        ),
        ..Syntax::default()
    };
    let timeout = |grammar: &mut Grammar, line: &str, state: &mut State, colors: &mut [Style]| {
        grammar.line(line, state, colors)?;
        if line.starts_with("/*") {
            Err(-110)
        } else {
            Ok(())
        }
    };
    // Simulate expiry after opening the comment. Retrying must not
    // inherit the unfinished line's comment state or expose its colors.
    assert_eq!(
        syntax.update_with(&doc, 0, doc.lines, timeout),
        (true, true)
    );
    assert_eq!(syntax.color(0, 1), Style::Keyword.color());
    assert_eq!(syntax.color(1, 0), None);
    assert_eq!(syntax.update(&doc, 0, doc.lines), (true, false));
    assert_eq!(syntax.color(2, 0), Style::Comment.color());
    assert_eq!(syntax.color(4, 0), Style::Keyword.color());
    assert_eq!(syntax.color(5, 10), Style::String.color());
    assert_eq!(syntax.color(6, 11), Style::Number.color());

    // A persistently slow line must still terminate highlighting.
    syntax.changed(0);
    assert_eq!(
        syntax.update_with(&doc, 0, doc.lines, timeout),
        (true, true)
    );
    assert_eq!(
        syntax.update_with(&doc, 0, doc.lines, timeout),
        (true, false)
    );
    assert_eq!(syntax.label(), "Plain Text (syntax unavailable)");
    assert_eq!(syntax.color(0, 1), None);
}
