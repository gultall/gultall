"""QEMU hardware, display and disk configuration."""
import argparse
from pathlib import Path
import re
import subprocess
from build.common import BUILD, FIRMWARE, FIXTURE_IMAGE, FIXTURE_PORT
from image.boot import host_share_tag


def ext4_disk_options(image):
    # QEMU doubles literal commas inside a key-value option.
    filename = str(image.resolve()).replace(",", ",,")
    return ["-drive", f"if=none,id=ext4,format=raw,readonly=on,file={filename}",
            "-device", "virtio-blk-pci,disable-legacy=on,drive=ext4,addr=07.0"]


def command(cpus, ram, log, debug=False, display="none", keyboard=False, ps2=False, graphics=False,
            ext4_image=None, system_image=None, host_share_socket=None, share_tag=None, data_image=None,
            fixture_image=None, network=None):
    args = ["qemu-system-x86_64", "-machine", "q35" if ps2 else "q35,i8042=off", "-accel", "kvm", "-cpu", "qemu64,+nx,+fxsr,+sse,+sse2", "-smp", str(cpus), "-m", str(ram),
            "-drive", f"if=pflash,format=raw,readonly=on,file={FIRMWARE}",
            "-display", display, "-serial", log, "-monitor", "none", "-no-reboot",
            "-device", "isa-debug-exit,iobase=0xf4,iosize=0x04"]
    if system_image is not None or network is not None:
        # Installation identities and automatic network configuration need entropy.
        args[args.index("-cpu") + 1] += ",+rdrand"
    if network == "none":
        args += ["-nic", "none"]
    elif network is not None:
        if network == "user":
            backend = "user,id=n0"
        elif isinstance(network, tuple) and len(network) == 2:
            guest, peer = (str(Path(path).resolve()).replace(",", ",,") for path in network)
            if guest == peer:
                raise ValueError("guest and peer datagram paths must be distinct")
            backend = (f"dgram,id=n0,local.type=unix,local.path={guest},"
                       f"remote.type=unix,remote.path={peer}")
        else:
            raise ValueError("expected 'none', 'user' or a pair of datagram paths")
        args += ["-netdev", backend, "-device", "virtio-net-pci,disable-legacy=on,netdev=n0"]
    if system_image is not None:
        filename = str(system_image.resolve()).replace(",", ",,")
        args += ["-drive", f"if=none,id=system,format=raw,cache=writeback,file={filename}",
                 "-device", "virtio-blk-pci,disable-legacy=on,drive=system,addr=07.0,bootindex=1"]
    else:
        filename = str((fixture_image or BUILD / FIXTURE_IMAGE).resolve()).replace(",", ",,")
        args += ["-drive", f"if=none,id=fixture,format=raw,snapshot=on,file={filename}",
                 "-device", f"virtio-blk-pci,disable-legacy=on,drive=fixture,addr={FIXTURE_PORT},bootindex=1"]
    if data_image is not None:
        filename = str(data_image.resolve()).replace(",", ",,")
        args += ["-drive", f"if=none,id=data,format=raw,cache=writeback,file={filename}",
                 "-device", "virtio-blk-pci,disable-legacy=on,drive=data,addr=08.0"]
    if host_share_socket is not None:
        tag = host_share_tag() if share_tag is None else share_tag
        if system_image is None or re.fullmatch(r"[A-Za-z0-9_.-]{1,36}", tag) is None:
            raise ValueError("host sharing requires a system disk and a nonempty valid mount tag")
        path = str(host_share_socket.resolve()).replace(",", ",,")
        size = str(ram)
        if size.isdecimal():
            size += 'M'
        args[args.index('-machine') + 1] += ',memory-backend=gultall-shared-ram'
        args += ['-object', f'memory-backend-memfd,id=gultall-shared-ram,size={size},share=on',
                 '-chardev', f'socket,id=gultall-host,path={path}',
                 '-device', f'vhost-user-fs-pci,chardev=gultall-host,tag={tag}']
    if graphics:
        args += ["-vga", "none", "-device", "VGA,id=display0",
                 "-device", "virtio-gpu-pci,id=display1",
                 "-device", "virtio-keyboard-pci,id=kbd0,display=display0",
                 "-device", "virtio-keyboard-pci,id=kbd1,display=display1",
                 "-device", "virtio-mouse-pci,id=mouse,display=display1"]
    elif keyboard:
        args += ["-device", "virtio-keyboard-pci"]
    if ext4_image is not None:
        args += ext4_disk_options(ext4_image)
    if debug:
        args += ["-gdb", "tcp:127.0.0.1:1234", "-S"]
    return args


def interactive_display(graphics, frontend, env):
    """Select an interactive frontend with relative pointer capture on Wayland."""
    wayland = env.get("WAYLAND_DISPLAY") or env.get("WAYLAND_SOCKET")
    if frontend == "auto":
        frontend = "gtk"
        if graphics and wayland:
            backends = subprocess.check_output(
                ["qemu-system-x86_64", "-display", "help"], text=True)
            if "sdl" in backends.splitlines():
                frontend = "sdl"
            elif env.get("DISPLAY"):
                # GTK can recenter a relative pointer through X11/Xwayland.
                env.setdefault("GDK_BACKEND", "x11")
    if frontend == "sdl" and wayland:
        env.setdefault("SDL_VIDEODRIVER", "wayland")
    return "gtk,show-tabs=on" if graphics and frontend == "gtk" else frontend


def memory_size(value):
    """QEMU memory notation: an integer in MiB, or an explicit M/G suffix."""
    if not re.fullmatch(r"[1-9][0-9]*[MG]?", value):
        raise argparse.ArgumentTypeError("RAM must be positive MiB or use M/G units (for example 4G)")
    return value
