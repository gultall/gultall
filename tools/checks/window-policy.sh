#!/usr/bin/env bash
set -euo pipefail
python3 tools/test.py ui
mkdir -p build/window-test
rustc --edition=2024 --crate-type=rlib --crate-name gultall_syscall userspace/libraries/gultall.rs -o build/window-test/libgultall_syscall.rlib
rustc --edition=2024 --crate-type=rlib --crate-name gultall_settings --extern gultall_syscall=build/window-test/libgultall_syscall.rlib userspace/libraries/settings.rs -o build/window-test/libgultall_settings.rlib
clang -c -fPIC -Wall -Wextra -Werror -DGULTALL_ICON_HOST -DLODEPNG_NO_COMPILE_DISK -DLODEPNG_NO_COMPILE_ANCILLARY_CHUNKS -DLODEPNG_NO_COMPILE_ERROR_TEXT vendor/lodepng/lodepng.c -o build/window-lodepng.o
clang -c -fPIC -Wall -Wextra -Werror -DGULTALL_ICON_HOST -DLODEPNG_NO_COMPILE_DISK -DLODEPNG_NO_COMPILE_ANCILLARY_CHUNKS -DLODEPNG_NO_COMPILE_ERROR_TEXT -I vendor/lodepng userspace/libraries/launcher_png.c -o build/window-launcher-png.o
rustc --edition=2024 --test --extern gultall_syscall=build/window-test/libgultall_syscall.rlib --extern gultall_settings=build/window-test/libgultall_settings.rlib -L dependency=build/window-test -C link-arg=build/window-lodepng.o -C link-arg=build/window-launcher-png.o userspace/desktop/compositor/compositor.rs -o build/window-policy-test
build/window-policy-test
clang -c -fPIC -Wall -Wextra -Werror -DGULTALL_ICON_HOST -DLODEPNG_NO_COMPILE_DISK -I vendor/lodepng userspace/libraries/png_encode.c -o build/window-png-encode.o
gzip -dc vendor/wuffs/wuffs-v0.4.0-alpha.12.c.gz > build/window-test/wuffs-v0.4.c
clang -c -fPIC -DGULTALL_IMAGE_HOST -I build/window-test userspace/libraries/image_decode.c -o build/window-image-decode.o
rustc --edition=2024 --cfg desktop_shell_payload --test --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib -L dependency=build/ui-test -C link-arg=build/window-lodepng.o -C link-arg=build/window-launcher-png.o -C link-arg=build/window-png-encode.o -C link-arg=build/window-image-decode.o userspace/desktop/desktop_shell/desktop_shell.rs -o build/desktop-shell-policy-test
build/desktop-shell-policy-test
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib userspace/applications/appearance/appearance.rs -o build/appearance-policy-test
build/appearance-policy-test
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib userspace/applications/control_panel/date_time_settings.rs -o build/date-time-settings-policy-test
build/date-time-settings-policy-test
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib userspace/applications/control_panel/keyboard_settings.rs -o build/input-applet-policy-test
build/input-applet-policy-test
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib -C link-arg=build/window-lodepng.o -C link-arg=build/window-launcher-png.o userspace/applications/control_panel/control_panel.rs -o build/control-panel-policy-test
build/control-panel-policy-test
python3 tools/pci_names.py
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib -C link-arg=build/window-lodepng.o -C link-arg=build/window-launcher-png.o userspace/applications/system_properties/system_properties.rs -o build/system-properties-policy-test
build/system-properties-policy-test
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib userspace/commands/lspci.rs -o build/lspci-test
build/lspci-test
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib --extern gultall_ui=build/ui-test/libgultall_ui.rlib userspace/desktop/terminal/terminal.rs -o build/terminal-policy-test
build/terminal-policy-test
rustc --edition=2024 --test -L dependency=build/ui-test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib --extern gultall_text=build/ui-test/libgultall_text.rlib --extern gultall_settings=build/ui-test/libgultall_settings.rlib userspace/desktop/network_status/network_status.rs -o build/network-status-test
build/network-status-test
rustc --edition=2024 --test --extern gultall_syscall=build/ui-test/libgultall_syscall.rlib userspace/commands/ping.rs -o build/ping-test
build/ping-test
