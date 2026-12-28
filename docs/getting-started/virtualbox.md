# Run in VirtualBox

Start with a [fresh system disk](building.md), VirtualBox 7.2 and `qemu-img` on Linux. Use an unused machine name and VDI path. The VDI is a writable copy. Keep it at the registered path.

```sh
qemu-img convert -f raw -O vdi build/gultall-system.img "$PWD/build/gultall.vdi"
VBoxManage createvm --name Gultall --ostype Other_64 --register
VBoxManage modifyvm Gultall --chipset ich9 --firmware efi --memory 1024 --cpus 2 \
  --graphicscontroller vmsvga --paravirtprovider minimal --ioapic on --nic1 none \
  --uart1 0x3f8 4 --uartmode1 file "$PWD/build/virtualbox-serial.log"
VBoxManage storagectl Gultall --name Release --add pcie --controller NVMe \
  --portcount 1 --hostiocache on --bootable on
VBoxManage storageattach Gultall --storagectl Release --port 0 --device 0 \
  --type hdd --medium "$PWD/build/gultall.vdi"
VBoxManage startvm Gultall --type gui
```

For subsequent boots use only the last command or select **Start** in Manager. Leave Secure Boot and 3D acceleration off. Keep PS/2 input and the disk on NVMe. The live session needs no Guest Additions.

Open **Menu → Terminal** and run `disk list` to check NVMe detection. Run `shutdown` to power off. If startup stalls, inspect `build/virtualbox-serial.log` and [boot troubleshooting](troubleshooting.md).

The M48a desktop and shutdown check used VirtualBox 7.2.24 headless with a second scratch controller. A second disk is optional for ordinary use. For command options see the [VBoxManage reference](https://docs.oracle.com/en/virtualization/virtualbox/7.2/user/vboxmanage.html).
