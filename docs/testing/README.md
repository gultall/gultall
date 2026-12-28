# Test a change

Run `just test` from the repository root for the Rust and Python host suites. See [test prerequisites and guest checks](../../tools/TESTING.md). Put disposable outputs in `build/` and use a new output directory for each run.

For a desktop smoke test, [build the system](../getting-started/building.md), [boot in QEMU](../getting-started/qemu.md), open Terminal, run `fetch`, reboot and check that the desktop returns. Shut down from inside the guest.

For an automated Q35 run without KVM use the headless harness with software emulation. It needs QEMU and OVMF and can take longer than a hardware-accelerated run.

```sh
python3 tools/test.py hypervisors build/gultall-system.img build/q35-check --platform q35 --accel tcg
```

For performance work see [build caching and boot benchmarks](build-and-benchmarks.md). For device changes record the firmware, controller and device IDs alongside the result. Compare them with the [tested ThinkPads](../getting-started/thinkpads.md).
