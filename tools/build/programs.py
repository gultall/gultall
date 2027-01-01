"""Program catalog, source locations and command definitions."""
from build.common import BUILD, ROOT


TOYBOX_APPLETS = {
    "cksum": ("cksum", ()), "crc32": ("cksum", ("TOYBOX_CRC32",)),
    "dirname": ("path", ()), "basename": ("path", ("TOYBOX_BASENAME",)),
    **{name: (name, ()) for name in
       ("which", "unlink", "base64", "strings", "rev", "uniq", "sort", "sha256sum", "file")},
}
COMMANDS = ("man pager disk format df du fsck ansidemo printenv cat dmesg echo ls write cp mv find grep ln rm mkdir rmdir head tail wc cmp stat sleep test true false clear now cal cowsay pwd pointerdemo shutdown reboot remount-root automatic-login repair-sign-in acl chown chmod quarantine passwd useradd userdel tag administrator runas whoami id uptime".split()
            + list(TOYBOX_APPLETS))
MAN_ALLOCATION_CASES = [0, 3, 4, 6, 7, 8, 12, 68]
MAN_ALLOCATION_PAYLOADS = {f"man_alloc{n}" for n in MAN_ALLOCATION_CASES}
MAN_OUTPUT_PAYLOADS = {f"man_output{n}" for n in range(1,5)}
MAN_INPUT_PAYLOADS = {f"man_input{n}" for n in range(1,5)}
MAN_TEST_PAYLOADS = MAN_ALLOCATION_PAYLOADS | MAN_OUTPUT_PAYLOADS | MAN_INPUT_PAYLOADS
SBASE_SUPPORT = tuple(f"vendor/sbase/libutil/{name}.c" for name in (
    "ealloc", "eprintf", "eregcomp", "fshut", "reallocarray", "strlcat", "strlcpy", "strtonum",
)) + tuple(f"vendor/sbase/libutf/{name}.c" for name in (
    "rune", "utf", "runetype", "isdigitrune", "isspacerune",
))
AWK_GENERATED = BUILD / "awk"
GZIP_SOURCES = ("userspace/commands/hosted/gzip.c",) + tuple(
    f"vendor/zlib/{name}.c" for name in
    ("adler32", "crc32", "deflate", "inflate", "inftrees", "inffast", "trees", "zutil")
)
HOSTED_TOOLS = {
    **{name: (f"vendor/sbase/{name}.c", *SBASE_SUPPORT) for name in ("sed", "expr")},
    "awk": tuple(f"vendor/onetrueawk/{name}.c" for name in
                 ("b", "lex", "lib", "main", "math", "parse", "run", "tran")) +
           (AWK_GENERATED / "awkgram.tab.c", AWK_GENERATED / "proctab.c"),
    **{name: (f"userspace/commands/hosted/{name}.c",) for name in ("xargs", "patch", "tar")},
    "gzip": GZIP_SOURCES,
    "gunzip": GZIP_SOURCES,
    **{name: (f"vendor/toybox/hosted/{name}.c",) for name in
       ("tee", "cut", "seq", "nl", "fold", "touch", "xxd")},
    "tr": ("vendor/openbsd/tr/tr.c", "vendor/openbsd/tr/str.c"),
    "diff": tuple(f"vendor/openbsd/diff/{name}.c" for name in
                  ("diff", "diffdir", "diffreg", "xmalloc")),
    **{name: (f"userspace/commands/hosted/{name}.c",) for name in
       ("readlink", "realpath", "tree", "time", "watch", "fortune")},
}
MLIBC_PROBES = ("mlibc_probe", "mlibc_copy", "mlibc_posix_probe")
CARD_GAMES = {"pine_pairs": "pine-pairs", "summit_stacks": "summit-stacks", "scopa": "scopa"}
BOARD_GAMES = {"checkers", "minesweeper"}
DESKTOP_APPS = {"checkers": "checkers", "minesweeper": "minesweeper",
               "sunday_drive": "sunday-drive", "sand_sparks": "sand-sparks",
               "appearance": "appearance", "clipboard_prefs": "clipboard-preferences", "clipboard_viewer": "clipboard", "image_viewer": "image-viewer", "pdf_viewer": "pdf-viewer", "font_viewer": "font-viewer",
               "json_editor": "json-editor", "hex_editor": "hex-editor", "calculator": "calculator", "paint": "paint", "stickers": "stickers",
               "resource_monitor": "resource-monitor", "file_manager": "file-manager", "user_manager": "user-manager",
               "date_time_settings": "date-time-settings", "association_settings": "file-associations",
               "control_panel": "control-panel", "system_properties": "system-properties",
               "keyboard_settings": "keyboard-settings", "mouse_settings": "mouse-settings",
               "automatic_login_settings": "automatic-login-settings", "power_settings": "power-settings"}
DOCUMENTED_PAYLOADS = set(COMMANDS) | {"fetch", "lspci", "lsusb", "ping", "folder_action", "open", "command_fixture", "shell", "terminal", "editor", "bitblast", "surfacedemo"} | MAN_TEST_PAYLOADS | set(MLIBC_PROBES) | HOSTED_TOOLS.keys() | CARD_GAMES.keys() | DESKTOP_APPS.keys()
FONT_ASSETS = {
    "JetBrainsMonoNL-BoldItalic.ttf": "vendor/jetbrains-mono/JetBrainsMonoNL-BoldItalic.ttf",
    "JetBrainsMonoNL-Italic.ttf": "vendor/jetbrains-mono/JetBrainsMonoNL-Italic.ttf",
    "JetBrainsMonoNL-Bold.ttf": "vendor/jetbrains-mono/JetBrainsMonoNL-Bold.ttf",
    "JetBrainsMonoNL-Regular.ttf": "vendor/jetbrains-mono/JetBrainsMonoNL-Regular.ttf",
    "LiberationSans-Regular.ttf": "vendor/liberation-sans/LiberationSans-Regular.ttf",
    "JetBrainsMono-OFL.txt": "vendor/jetbrains-mono/OFL.txt",
    "SourceSans3-Regular.ttf": "vendor/source-sans-3/SourceSans3-Regular.ttf",
    "SourceSans3-OFL.txt": "vendor/source-sans-3/OFL.txt",
    "Inter-Regular.ttf": "vendor/inter/Inter-Regular.ttf",
    "Inter-OFL.txt": "vendor/inter/OFL.txt",
    "NotoSans-Regular.ttf": "vendor/noto-sans/NotoSans-Regular.ttf",
    "NotoSans-OFL.txt": "vendor/noto-sans/OFL.txt",
    "LiberationSans-OFL.txt": "vendor/liberation-sans/OFL.txt",
    "FTL.TXT": "vendor/freetype/FTL.TXT",
    "DejaVuSans.ttf": "vendor/dejavu-sans/DejaVuSans.ttf",
    "DejaVuSansMono.ttf": "vendor/dejavu-sans/DejaVuSansMono.ttf",
    "DejaVuSansMono-Bold.ttf": "vendor/dejavu-sans/DejaVuSansMono-Bold.ttf",
    "DejaVuSerif.ttf": "vendor/dejavu-sans/DejaVuSerif.ttf",
    "DejaVuSans-LICENSE.txt": "vendor/dejavu-sans/LICENSE",
}
NORMAL_PAYLOADS = set(COMMANDS) | HOSTED_TOOLS.keys() | {"fetch", "lspci", "lsusb", "ping", "folder_action", "open", "shell", "ipc_coordinator", "ipc_worker", "filesystem", "filesystem_rust", "keyboard", "init", "compositor", "desktop_shell", "terminal", "editor", "find_window", "greeter"} | CARD_GAMES.keys() | DESKTOP_APPS.keys()
SESSION_PAYLOADS = {"login_actions": "/usr/libexec/login-actions", "runasd": "/usr/libexec/runasd",
                    "mountd": "/usr/libexec/mountd", "network_status": "/usr/libexec/network-status",
                    "fat_volume": "/usr/libexec/fat-volume",
                    "crashd": "/usr/libexec/crashd", "welcome": "/etc/login.d/welcome"}
INSTALLER_FILES = {"/bin/bitblast"}
APPLICATION_ICONS = {
    "bitblast": "installer", "editor": "editor", "surfacedemo": "teal-demo",
    "terminal": "terminal", "welcome": "welcome", "find_window": "find",
    **DESKTOP_APPS,
    **CARD_GAMES,
    "clipboard_prefs": "appearance",
    "clipboard_viewer": "text-file",
    "date_time_settings": "date-time-settings",
    "association_settings": "file-associations",
    "automatic_login_settings": "automatic-login",
    "keyboard_settings": "keyboard",
    "mouse_settings": "mouse",
    "power_settings": "power",
}
# These M9c programs are included in qualification images.
SYSTEM_PAYLOADS = NORMAL_PAYLOADS - {"filesystem", "filesystem_rust"}
SYSTEM_PAYLOADS.update(("pdf_render", "archive_reader"))
C_FLAGS = ["clang", "-c", "-target", "x86_64-none-elf", "-Os", "-ffreestanding",
           "-fno-stack-protector", "-fno-pic", "-mno-red-zone", "-Wall", "-Wextra", "-Werror"]


def payload_basename(stem):
    if stem in {"find_window", "desktop_shell", "folder_action"}:
        return stem.replace("_", "-")
    return DESKTOP_APPS.get(stem, CARD_GAMES.get(stem, stem))


def c_source(source):
    if source == "keyboard_line":
        return "userspace/commands/keyboard_line.c"
    if source == "example":
        return "userspace/examples/example.c"
    if "/" not in source:
        return f"userspace/tests/{source}.c"
    return f"userspace/{source}.c"


def rust_source(source):
    if source in {"clipboard_prefs", "association_settings", "date_time_settings",
                  "automatic_login_settings", "keyboard_settings", "mouse_settings", "power_settings"}:
        return f"userspace/applications/control_panel/{source}.rs"
    if source.startswith("tests/"):
        return f"userspace/{source}.rs"
    if source == "example":
        return "userspace/examples/example.rs"
    if source in {"fetch", "open", "folder_action"}:
        return f"userspace/commands/{source}.rs"
    for group in ("applications", "desktop", "games", "services", "commands"):
        entry = f"userspace/{group}/{source}/{source}.rs"
        if (ROOT / entry).is_file():
            return entry
    return f"userspace/tests/{source}.rs"
