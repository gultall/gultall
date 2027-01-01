//! One modern virtio-net function. Only the worker accesses rings after
//! activation. The permanent IRQ route contains no pointers into DMA storage.
use crate::{
    arch, clock,
    heap::Owned,
    memory::dma_page::DmaPage,
    network::Stack,
    pci::{Function, Region},
    process::{TaskDeadline, now},
    sync::Lock,
    task::{self, Task, WakeBatch},
    virtio_pci::{self, Pci, Vector},
};
use core::{
    ptr,
    sync::atomic::{AtomicUsize, Ordering, fence},
};
use gultall_core::{
    Error,
    virtio_net::{DEPTH, FRAME, HEADER, Ring},
};

const MAC: u32 = 1 << 5;
const STATUS: u32 = 1 << 16;
const RX: u16 = 0;
const TX: u16 = 1;

struct Queue {
    number: u16,
    ring: Ring,
    notify: Region,
    offset: u64,
    descriptors: DmaPage,
    available: DmaPage,
    used: DmaPage,
    slots: [Option<DmaPage>; DEPTH],
}

impl Queue {
    fn prepare(pci: Pci, number: u16) -> Result<Self, Error> {
        let c = pci.common;
        c.w16(22, number);
        let ring = Ring::new(c.r16(24), number == RX)?;
        let depth = ring.depth();
        if c.r16(28) != 0 {
            return Err(Error::Unsupported);
        }
        let offset = u64::from(c.r16(30)) * u64::from(pci.notify_multiplier);
        if offset & 1 != 0 || offset + 2 > pci.notify.len {
            return Err(Error::Invalid);
        }
        c.w16(24, depth);
        c.w16(26, 0);
        if c.r16(26) != 0 || c.r16(24) != depth {
            return Err(Error::Unsupported);
        }
        let mut q = Self {
            number,
            ring,
            notify: pci.notify,
            offset,
            descriptors: DmaPage::alloc()?,
            available: DmaPage::alloc()?,
            used: DmaPage::alloc()?,
            slots: [const { None }; DEPTH],
        };
        for id in 0..usize::from(depth) {
            let page = DmaPage::alloc()?;
            // SAFETY: private zero-filled descriptor page, 16 bytes per slot.
            unsafe {
                q.descriptors
                    .ptr::<u64>()
                    .add(id * 2)
                    .write(page.physical().value());
            }
            q.slots[id] = Some(page);
            if number == RX {
                q.post(id, FRAME);
            }
        }
        Ok(q)
    }

    fn enable(&self, c: Region) {
        c.w16(22, self.number);
        virtio_pci::enable_split_queue(c, &self.descriptors, &self.available, &self.used);
    }

    fn post(&mut self, id: usize, bytes: usize) {
        let (index, posted) = self
            .ring
            .post(id, bytes, if self.number == TX { now() } else { 0 });
        // SAFETY: worker owns this free slot. Fixed ring bounds fit each page.
        // Publish contents and the available entry before transferring ownership.
        unsafe {
            let flags = if self.number == RX { 2u64 << 32 } else { 0 };
            self.descriptors
                .ptr::<u64>()
                .add(id * 2 + 1)
                .write_volatile(flags | (HEADER + bytes) as u64);
            let a = self.available.ptr::<u16>();
            a.add(index + 2).write_volatile(id as u16);
            fence(Ordering::Release);
            a.add(1).write_volatile(posted);
        }
    }

    fn kick(&self) {
        fence(Ordering::SeqCst);
        self.notify.w16(self.offset, self.number);
    }

    fn send(&mut self, frame: &[u8]) -> bool {
        if !(14..=FRAME).contains(&frame.len()) {
            return false;
        }
        let Some(id) = self.ring.next_free() else {
            return false;
        };
        let slot = self.slots[id].as_ref().unwrap();
        let bytes = frame.len().max(60);
        // SAFETY: TX slot has no outstanding descriptor and header + padded
        // Ethernet frame fit in one page. Never submit uninitialized padding.
        unsafe {
            let out = slot.ptr::<u8>();
            out.write_bytes(0, HEADER + bytes);
            ptr::copy_nonoverlapping(frame.as_ptr(), out.add(HEADER), frame.len());
        }
        self.post(id, bytes);
        self.kick();
        true
    }

    fn pending(&self) -> Result<u16, Error> {
        // SAFETY: used.idx is a permanently mapped device-owned u16 during service.
        self.ring
            .pending(unsafe { self.used.ptr::<u16>().add(1).read_volatile() })
    }

    fn drain(&mut self, mut complete: impl FnMut(&DmaPage, usize)) -> Result<(), Error> {
        let n = self.pending()?;
        fence(Ordering::Acquire);
        let mut recycle = [0; DEPTH];
        for id in &mut recycle[..usize::from(n)] {
            let index = self.ring.used_offset();
            // SAFETY: index within checked ring, entries acquired from used.idx.
            let (i, len) = unsafe {
                let entry = self.used.ptr::<u32>().add(1 + index * 2);
                (
                    entry.read_volatile() as usize,
                    entry.add(1).read_volatile() as usize,
                )
            };
            let bytes = self.ring.complete(i, len)?;
            complete(self.slots[i].as_ref().unwrap(), bytes);
            *id = i;
        }
        // Don't recycle within the batch. A duplicate ID must hit a free slot.
        if self.number == RX && n != 0 {
            for &id in &recycle[..usize::from(n)] {
                self.post(id, FRAME);
            }
            self.kick();
        }
        Ok(())
    }
}

struct Device {
    function: Function,
    pci: Pci,
    mac: [u8; 6],
    status: bool,
    rx: Queue,
    tx: Queue,
    timer: TaskDeadline,
}
static PENDING: Lock<Option<Owned<Device>>> = Lock::new(None);
static VECTOR: AtomicUsize = AtomicUsize::new(0);
struct Events {
    table: Option<Region>,
    pending: bool,
    waiter: *mut Task,
}
// SAFETY: only registered while worker is live. All accesses under EVENTS.
unsafe impl Send for Events {}
static EVENTS: Lock<Events> = Lock::new(Events {
    table: None,
    pending: false,
    waiter: ptr::null_mut(),
});

fn configuration(pci: Pci, status: bool) -> Result<(u8, [u8; 6], Option<bool>), Error> {
    for _ in 0..32 {
        let generation = pci.common.r8(21);
        let mac = core::array::from_fn(|i| pci.config.r8(i as u64));
        let carrier = status.then(|| pci.config.r16(6) & 1 != 0);
        if generation == pci.common.r8(21) && mac != [0; 6] && mac[0] & 1 == 0 {
            return Ok((generation, mac, carrier));
        }
    }
    Err(Error::Invalid)
}

fn reset(c: Region) -> Result<(), Error> {
    let until = clock::monotonic_ns()?.saturating_add(100_000_000);
    c.w8(20, 0);
    while c.r8(20) != 0 {
        if clock::monotonic_ns()? >= until {
            return Err(Error::Timeout);
        }
        core::hint::spin_loop();
    }
    Ok(())
}

pub fn probe(function: Function) -> Result<(), Error> {
    // M49a has no cross-interface route selection.
    if PENDING.lock().is_some() {
        return Err(Error::Unsupported);
    }
    let pci = virtio_pci::discover(function, 6)?;
    // OVMF can leave an unused NIC with memory decoding off. BAR probing
    // disabled DMA. Enable only MMIO and keep legacy interrupts disabled.
    function.write_word(4, (function.word(4) | 0x402) & !4);
    let c = pci.common;
    reset(c)?;
    c.w8(20, 3);
    let status = virtio_pci::negotiate_direct_dma(function, c, |bits| {
        if bits & MAC == 0 {
            return Err(Error::Unsupported);
        }
        if bits & STATUS != 0 && (pci.config.len < 8 || pci.config.base & 1 != 0) {
            return Err(Error::Invalid);
        }
        Ok(bits & (MAC | STATUS))
    })? & STATUS
        != 0;
    let (_, mac, _) = configuration(pci, status)?;
    if c.r16(18) < 2 {
        return Err(Error::Unsupported);
    }
    for i in 0..pci.msix.len / 16 {
        pci.msix.w32(i * 16 + 12, 1);
    }
    c.w16(16, 0);
    if c.r16(16) != 0 {
        return Err(Error::Unsupported);
    }
    let device = Owned::try_init(|| {
        Ok(Device {
            function,
            pci,
            mac,
            status,
            rx: Queue::prepare(pci, RX)?,
            tx: Queue::prepare(pci, TX)?,
            timer: TaskDeadline::new()?,
        })
    })?;
    *PENDING.lock() = Some(device);
    Ok(())
}

pub fn activate() {
    let device = PENDING.lock().take();
    if let Some(device) = device
        && let Err(error) = start(device)
    {
        crate::klog::public!("NETWORK activation failed: {:?}", error);
    }
}
fn start(device: Owned<Device>) -> Result<(), Error> {
    let vector = Vector::reserve()?;
    let worker = task::construct_worker(worker_entry as *const () as u64)?;
    let vector = vector.publish();
    let pci = device.pci;
    let f = device.function;
    device.rx.enable(pci.common);
    device.tx.enable(pci.common);
    let apic = arch::by_index(0).apic;
    pci.msix.w32(0, 0xfee00000 | (apic << 12));
    pci.msix.w32(4, 0);
    pci.msix.w32(8, vector as u32);
    EVENTS.lock().table = Some(pci.msix);
    VECTOR.store(vector, Ordering::Release);
    crate::system_reports::platform::msix(vector, apic, f.0, "virtio-net");
    f.write_word(
        pci.msix_cap + 2,
        (f.word(pci.msix_cap + 2) | 0x8000) & !0x4000,
    );
    f.write_word(4, f.word(4) | 0x406);
    fence(Ordering::SeqCst);
    pci.common.w8(20, 15);
    device.rx.kick();
    *PENDING.lock() = Some(device);
    // SAFETY: permanent route published, DMA lifetime transfers to the worker.
    unsafe {
        task::publish_worker(worker);
    }
    crate::klog::public!("NETWORK virtio-net PCI={:06x}", f.0);
    Ok(())
}

pub fn interrupt(vector: usize) -> bool {
    if VECTOR.load(Ordering::Acquire) != vector {
        return false;
    }
    signal(Some(vector));
    true
}

pub fn wake() {
    signal(None)
}

fn signal(vector: Option<usize>) {
    let flags = arch::disable();
    let mut wakes = WakeBatch::new();
    let mut events = EVENTS.lock();
    if let Some(v) = vector {
        virtio_pci::queue_interrupt_mask(events.table.unwrap(), v, true);
    }
    events.pending = true;
    if !events.waiter.is_null() {
        wakes.wake(events.waiter);
    }
    drop(events);
    wakes.publish();
    arch::restore(flags);
}

extern "C" fn worker_entry() -> ! {
    let mut device = PENDING.lock().take().unwrap();
    let vector = VECTOR.load(Ordering::Acquire);
    {
        let mut stack = Stack::new(device.mac);
        while let Ok((generation, deadline)) = device.service(&mut stack) {
            let park = || {
                let flags = arch::disable();
                let mut events = EVENTS.lock();
                let me = task::current();
                task::prepare_park(me);
                events.waiter = me;
                virtio_pci::queue_interrupt_mask(device.pci.msix, vector, false);
                fence(Ordering::SeqCst);
                let mut wakes = WakeBatch::new();
                let c = device.pci.common;
                if events.pending
                    || device.rx.pending() != Ok(0)
                    || device.tx.pending() != Ok(0)
                    || c.r8(21) != generation
                    || c.r8(20) & 0xcf != 15
                    || now() >= deadline
                {
                    virtio_pci::queue_interrupt_mask(device.pci.msix, vector, true);
                    wakes.wake(me);
                }
                events.pending = false;
                drop(events);
                wakes.publish();
                // A self-wake still yields after one bounded batch.
                task::park(flags);
                let mut events = EVENTS.lock();
                events.waiter = ptr::null_mut();
                events.pending = false;
                virtio_pci::queue_interrupt_mask(device.pci.msix, vector, true);
            };
            if deadline == u64::MAX {
                park();
            } else {
                device.timer.wait(deadline, park);
            }
        }
        virtio_pci::queue_interrupt_mask(device.pci.msix, vector, true);
        let f = device.function;
        f.write_word(4, f.word(4) & !4);
        stack.fault();
        if reset(device.pci.common).is_err() {
            core::mem::forget(device);
            crate::klog::public!("NETWORK reset timeout, DMA quarantined");
        } else {
            drop(device);
        }
    }
    task::finish_worker()
}

impl Device {
    fn service(&mut self, stack: &mut Stack) -> Result<(u8, u64), Error> {
        if self.pci.common.r8(20) & 0xcf != 15 {
            return Err(Error::Invalid);
        }
        let (generation, mac, carrier) = configuration(self.pci, self.status)?;
        if mac != self.mac {
            return Err(Error::Invalid);
        }
        self.tx.drain(|_, bytes| stack.completed_tx(bytes))?;
        if self.tx.ring.deadline() <= now() {
            return Err(Error::Timeout);
        }
        stack.carrier(carrier);
        // Reserve space for due protocol timers under continuous RX.
        let reserve = 2.min(self.tx.ring.depth() / 2);
        let mut send = |frame: &[u8], reserve| {
            self.tx.ring.free() > reserve
                && self.pci.common.r8(20) & 0xcf == 15
                && self.pci.common.r8(21) == generation
                && carrier != Some(false)
                && self.tx.send(frame)
        };
        self.rx.drain(|slot, len| {
            // SAFETY: validated completion transfers this slot to the worker
            // until drain reposts it. No borrowed slice escapes receive().
            let data = unsafe { core::slice::from_raw_parts(slot.ptr::<u8>(), HEADER + len) };
            if carrier != Some(false) && data[0] == 0 && data[1] == 0 {
                stack.receive(&data[HEADER..], &mut |f| send(f, reserve));
            }
        })?;
        let deadline = stack.tick(&mut |f| send(f, 0)).min(self.tx.ring.deadline());
        Ok((generation, deadline))
    }
}
