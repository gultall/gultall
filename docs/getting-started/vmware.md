# Run in VMware Workstation

Use [the raw system disk](building.md), `qemu-img` and Workstation with virtual hardware version 21 support. From the repository root create a new VM directory once.

```sh
mkdir build/workstation
qemu-img convert -f raw -O vmdk build/gultall-system.img build/workstation/gultall.vmdk
cp docs/getting-started/gultall.vmx build/workstation/
```

1. Choose **File → Open** in Workstation and open `build/workstation/gultall.vmx`. Keep the VMDK alongside it.
2. Check that the boot disk is **NVMe 0:0**. The [VMX](gultall.vmx) selects Other 64-bit, EFI, Secure Boot off, two CPUs, 1 GiB RAM and VMware SVGA with 3D disabled. Keep PS/2 input. Leave the USB controller, network adapter and sound off.
3. Power on. In the live desktop open **Menu → Terminal**, run `disk list` and `df /data`, then `shutdown`. Power on the same VM to reuse your files.

If `vmrun` is installed you can start it with `vmrun -T ws start "$PWD/build/workstation/gultall.vmx" gui`. For diagnostics see `build/workstation/serial.log` and [boot troubleshooting](troubleshooting.md).

Workstation 26.0.1 build 25688693 was tested with the M45g live and installed systems. M45h also exercised NVMe and shutdown. This provides a starting configuration for M48a, whose Workstation boot remains unverified.
