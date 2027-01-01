"""Independent Ethernet peer for the QEMU Unix datagram NIC."""
from ipaddress import ip_address
from os import urandom
import socket
from struct import pack, unpack, unpack_from
from threading import Thread
import time


def ip(literal):
    return ip_address(literal).packed


SERVER = bytes.fromhex("020000000001")
HOST = bytes.fromhex("020000000042")
BROADCAST = b"\xff" * 6
SERVER4 = ip("192.0.2.1")
SERVER6 = ip("fe80::1")
HOST4 = ip("192.0.2.42")
HOST6 = ip("2001:db8:1::42")
LOCAL = ip("fe80::42")
LEASE4 = ip("192.0.2.37")
LEASE6 = ip("2001:db8:1::37")
PREFIX = ip("2001:db8:1::")
OFF4 = ip("198.51.100.42")
OFF6 = ip("2001:db8:2::42")


def checksum(data):
    data += bytes(len(data) % 2)
    total = sum(unpack(f"!{len(data)//2}H", data))
    while total >> 16:
        total = (total & 65535) + (total >> 16)
    return pack("!H", total ^ 65535)


def pseudo(src, dst, proto, n):
    if proto == 1:
        return b""
    return src + dst + pack("!HH", proto, n)


def ipv4(src, dst, proto, data):
    hdr = pack("!BBHHHBBH4s4s", 0x45, 0, len(data)+20, 1, 0, 64, proto, 0, src, dst)
    return b"\x08\x00" + hdr[:10] + checksum(hdr) + hdr[12:] + data


def ipv6(src, dst, proto, data):
    return b"\x86\xdd" + pack("!IHBB", 6 << 28, len(data), proto, 255) + src + dst + data


def packet(src, dst, proto, data):
    csum = checksum(pseudo(src, dst, proto, len(data)) + data)
    offset = 6 if proto == 17 else 2
    if proto == 17 and csum == bytes(2):
        csum = b"\xff\xff"
    return (ipv4 if len(src) == 4 else ipv6)(
        src, dst, proto, data[:offset] + csum + data[offset+2:])


def option(code, data):
    return pack("!HH", code, len(data)) + data


def options(data):
    values = {}
    while data:
        code, n = unpack_from("!HH", data)
        assert len(data) >= 4 + n
        values[code], data = data[4:4+n], data[4+n:]
    return values


class Peer:
    def __init__(self, directory, mode):
        self.mode = mode
        self.guest = str(directory / "G")
        self.address = str(directory / "H")
        self.mac = None
        self.dad = set()
        self.events = []
        self.requests = []
        self.responses = []
        self.sent_times = []
        self.delayed = None
        self.delay_next = False
        self.drop = False
        self.drop_sequence = None
        self.conflict = False
        self.discovers = 0
        self.solicits = 0
        self.failed = None
        self.done = False

    def __enter__(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_DGRAM)
        self.sock.bind(self.address)
        self.sock.settimeout(.1)
        self.worker = Thread(target=self.run, daemon=True)
        self.worker.start()
        return self

    def __exit__(self, *args):
        self.done = True
        self.worker.join()
        self.sock.close()
        if self.failed:
            raise self.failed

    def run(self):
        try:
            while not self.done:
                if self.delayed and time.monotonic() >= self.delayed[0]:
                    _, reply, mac = self.delayed
                    self.delayed = None
                    self.send(reply, mac)
                try:
                    frame, origin = self.sock.recvfrom(2048)
                except TimeoutError:
                    continue
                assert origin == self.guest, origin
                self.receive(frame)
        except Exception as e:
            self.failed = e

    def send(self, data, src=SERVER, dst=None):
        self.sock.sendto(((dst or self.mac) + src + data).ljust(60, b"\0"), self.guest)

    def receive(self, frame):
        dst_mac, self.mac, eth, p = frame[:6], frame[6:12], frame[12:14], frame[14:]
        if eth == b"\x08\x06":
            target = p[24:28]
            if target == ip("192.0.2.99"):
                self.events.append("unresolved")
            if p[6:8] == b"\0\1" and target in (HOST4, SERVER4):
                mac = HOST if target == HOST4 else SERVER
                self.send(eth + p[:6] + b"\0\2" + mac + target + p[8:18], mac)
                self.events.append("ARP")
            if p[14:18] == bytes(4) and target == LEASE4:
                self.events.append("probe")
            return
        if eth == b"\x08\0":
            assert p[0] == 0x45 and checksum(p[:20]) == bytes(2)
            src, dst, proto = p[12:16], p[16:20], p[9]
            data = p[20:unpack_from("!H", p, 2)[0]]
        elif eth == b"\x86\xdd":
            src, dst, proto = p[8:24], p[24:40], p[6]
            data = p[40:40+unpack_from("!H", p, 4)[0]]
        else:
            return
        if proto not in (1, 17, 58):
            return
        assert checksum(pseudo(src, dst, proto, len(data)) + data) == bytes(2), (src, dst, proto)
        if proto == 17:
            ports = unpack_from("!HH", data)
            if ports == (68, 67) and self.mode in ("v4", "dual", "late-servers") and not self.conflict:
                self.dhcp4(data[8:])
            if ports == (546, 547) and self.mode in ("managed", "late-servers", "late-other"):
                self.dhcp6(src, data[8:])
        elif proto == 58 and data[0] in (133, 135, 136):
            assert p[7] == 255 and data[1] == 0
            self.nd(src, data)
        elif data[0] in (8, 128):
            assert dst in (HOST4, HOST6, LOCAL, OFF4, OFF6)
            assert dst_mac == (SERVER if dst in (OFF4, OFF6) else HOST)
            assert self.delayed is None, "guest sent another probe before the delayed reply"
            self.sent_times.append(time.monotonic())
            self.requests.append((src, dst, data[4:]))
            if not self.drop and data[6:8] != self.drop_sequence:
                reply = packet(dst, src, proto, bytes([0 if proto == 1 else 129, 0, 0, 0]) + data[4:])
                if self.delay_next:
                    self.delay_next = False
                    self.delayed = (time.monotonic() + 1.25, reply, dst_mac)
                else:
                    self.send(reply, dst_mac)
                    self.send(reply, dst_mac)  # duplicate must never satisfy another probe
        elif data[0] in (0, 129):
            assert dst_mac == HOST and data[1] == 0
            self.responses.append((src, dst, data[4:]))

    def nd(self, src, data):
        if data[0] == 133:
            if self.mode in ("slaac", "dual", "managed", "late-servers"):
                self.advertise()
            return
        target = data[8:24]
        if data[0] == 136:
            self.events.append(("NA", target))
        elif src == bytes(16):
            self.dad.add(target)
        elif target in (HOST6, LOCAL, SERVER6):
            mac = SERVER if target == SERVER6 else HOST
            na = pack("!BBHI", 136, 0, 0, 0x60000000) + target + b"\x02\x01" + mac
            self.send(packet(target, src, 58, na), mac)
            self.events.append("NS")

    def advertise(self, lifetime=900):
        managed = self.mode in ("managed", "late-servers")
        flags = 128 if managed else 64 if self.mode == "late-other" else 0
        ra = pack("!BBHBBHII", 134, 0, 0, 64, flags, lifetime, 0, 0)
        ra += b"\x01\x01" + SERVER
        ra += pack("!BBBBIII", 3, 4, 64, 128 if managed else 192, 900, 600, 0) + PREFIX
        self.send(packet(SERVER6, ip("ff02::1"), 58, ra), dst=bytes.fromhex("333300000001"))
        self.events.append("RA")

    def withdraw_v4(self):
        self.conflict = True
        arp = pack("!HHBBH", 1, 0x800, 6, 4, 1) + SERVER + LEASE4 + bytes(6) + LEASE4
        self.send(b"\x08\x06" + arp, dst=BROADCAST)

    def dhcp4(self, data):
        assert data[:3] == b"\1\1\6" and data[28:34] == self.mac
        assert data[236:240] == bytes.fromhex("63825363")
        opts = data[240:]
        while opts and opts[0] not in (53, 255):
            opts = opts[1:] if opts[0] == 0 else opts[2+opts[1]:]
        if not opts or opts[0] != 53 or opts[2] not in (1, 3):
            return
        kind = 2 if opts[2] == 1 else 5
        # The fifth discovery follows 1+2+4+8 seconds of backoff. Offer
        # ten seconds, then grant a normal lease so ping isn't time-sensitive.
        late = self.mode == "late-servers" and kind == 2
        if late:
            self.discovers += 1
            if self.discovers < 5:
                return
        reply = bytearray(data[:240])
        reply[0] = 2
        reply[16:24] = LEASE4 + SERVER4
        reply += bytes([53, 1, kind, 54, 4]) + SERVER4
        reply += b"\1\4\xff\xff\xff\0\3\4" + SERVER4 + b"\6\4" + SERVER4
        reply += pack("!BBIB", 51, 4, 10 if late else 900, 255)
        reply = reply.ljust(300, b"\0")
        udp = pack("!HHHH", 67, 68, 8+len(reply), 0) + reply
        self.send(packet(SERVER4, bytes([255])*4, 17, udp), dst=BROADCAST)
        self.events.append("OFFER" if kind == 2 else "ACK")

    def dhcp6(self, src, data):
        kind = data[0]
        opts = options(data[4:])
        server = b"\0\3\0\1" + SERVER
        if kind == 1:
            self.solicits += 1
        if self.mode == "late-other":
            if kind == 1:
                # Wait for router discovery to time out before advertising.
                self.advertise()
                return
            assert kind == 11 and 3 not in opts
            self.events.append("Information-request")
            association = b""
        else:
            if kind not in (1, 3):
                return
            late = self.mode == "late-servers" and kind == 1
            if late and self.solicits < 5:
                return
            if kind == 3:
                assert opts[2] == server
            t1, t2, preferred, valid = (4, 7, 8, 10) if late else (450, 750, 850, 900)
            ia = opts[3][:4] + pack("!II", t1, t2) + option(5, LEASE6 + pack("!II", preferred, valid))
            association = option(3, ia)
        reply = bytes([2 if kind == 1 else 7]) + data[1:4]
        reply += option(1, opts[1]) + option(2, server) + association + option(23, HOST6)
        udp = pack("!HHHH", 547, 546, 8+len(reply), 0) + reply
        self.send(packet(SERVER6, src, 17, udp))
        self.events.append("Advertise" if data[0] == 1 else "Reply")

    def wait(self, condition, timeout=4):
        end = time.monotonic() + timeout
        while not condition():
            if self.failed:
                raise self.failed
            assert time.monotonic() < end, (self.events, self.requests, self.responses)
            time.sleep(.02)

    def challenge(self, target, host):
        if len(host) == 16:
            group = ip("ff02::1:ff00:0")[:13] + target[-3:]
            ns = pack("!BBHI", 135, 0, 0, 0) + target + b"\1\1" + HOST
            self.send(packet(host, group, 58, ns), HOST, b"\x33\x33" + group[-4:])
            self.wait(lambda: ("NA", target) in self.events)
        payload = urandom(21)
        proto, kind = (1, 8) if len(host) == 4 else (58, 128)
        self.send(packet(host, target, proto, bytes([kind, 0, 0, 0]) + payload), HOST)
        self.wait(lambda: (target, host, payload) in self.responses)
