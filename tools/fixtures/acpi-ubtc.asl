// Synthetic USB-C callback. The device advertises a different page from
// the private mailbox that the nested AC sampling path tries to read.
DefinitionBlock ("", "SSDT", 2, "FOREST", "USBCHECK", 1)
{
    Scope (\_SB)
    {
        Device (UBTC)
        {
            Name (_HID, "USBC000")
            Name (_CRS, ResourceTemplate ()
            {
                Memory32Fixed (ReadWrite, 0x74EE5000, 0x1000)
            })
            OperationRegion (SUSC, SystemMemory, MAILBOX_ADDRESS, 1)
            Field (SUSC, ByteAcc, NoLock, Preserve) { SCMD, 8 }
            Method (SECM, 1, Serialized)
            {
                If (SCMD == Zero) { SCMD = Arg0 }
            }
            Method (ECRD, 0, Serialized) { SECM (2) }
            Method (NTFY, 0, Serialized)
            {
                ECRD ()
                Notify (UBTC, 0x80)
            }
        }
    }
    Name (DONE, Zero)
    Device (ACX0)
    {
        Name (_HID, "ACPI0003")
        Method (_PSR, 0, Serialized)
        {
            If (!DONE)
            {
                DONE = One
                \_SB.UBTC.NTFY ()
                Store ("UBTC callback unexpectedly returned", Debug)
            }
            Return (One)
        }
    }
}
