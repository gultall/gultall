//! Runtime USB class discovery and mass storage. The controller gate owns
//! transfer submission, completion dispatch and slot retirement. Namespace
//! updates happen after releasing that gate.
use super::{IoError, Online, Storage, bot, cancelled, flush_disk, read_blocks, write_blocks};
use crate::{
    block::{Device, Media, Statistics, WriteError, admin},
    fs_ref::{Pending, Retire, Strong},
    heap::Owned,
    pci::Function,
    process::TaskDeadline,
    shared::Shared,
    usb::{
        class::Binding,
        hid,
        hub::{Hub, ROUTED_PORTS},
        ownership::{
            EnumerateError, EnumerateOutcome, HubFault, HubStepResult, PortReset,
            run_gated_hub_step,
        },
        xhci::{HID_DEPTH, HID_PACKET, Management, Path, Port},
    },
    vfs::FsError,
};
use gultall_core::{
    Error,
    block::{BlockError, Geometry},
};

const PORT_POLL_NS: u64 = 200_000_000;
const HID_POLL_NS: u64 = 2_000_000;
const MAX_ROOT_RETRIES: u8 = 3;
const STORAGE_PROBE_TIMEOUT_NS: u64 = 15_000_000_000;

pub(crate) struct Attachment {
    host: &'static Storage,
    port: Port,
    geometry: Geometry,
    serial: crate::vfs::Sleeping<()>,
    statistics: Statistics,
}

impl Retire for Attachment {
    fn retire(&mut self, _: &mut Pending) {}
}

pub(super) struct Attached {
    identity: Strong<Attachment>,
    transport: Option<bot::Disk>,
    next: Option<Owned<Self>>,
}

impl Online {
    fn attachment(&mut self, path: Path) -> &mut Option<Owned<Attached>> {
        let mut at = &mut self.attachments;
        while at
            .as_ref()
            .is_some_and(|entry| entry.identity.port.path != path)
        {
            at = &mut at.as_mut().unwrap().next;
        }
        at
    }

    fn detach(&mut self, path: Path) -> Option<Owned<Attached>> {
        let at = self.attachment(path);
        let mut entry = at.take()?;
        *at = entry.next.take();
        Some(entry)
    }
}

impl Storage {
    pub(crate) fn start_hotplug(
        &'static self,
        function: Function,
        primary: bool,
    ) -> Result<(), Error> {
        let (ports, boot_hub) = {
            let live = self.online.lock().map_err(|_| Error::Invalid)?;
            let online = live.as_ref().ok_or(Error::Invalid)?;
            (
                online.host.runtime_ports(),
                online.root.as_ref().and_then(|root| root.hub),
            )
        };
        let media = Shared::new((
            MediaWorker {
                storage: self,
                function,
                primary,
                namespace: crate::filesystem::context()?.namespace,
                published: None,
            },
            TaskDeadline::new()?,
        ))?;
        let mut worker = Shared::new((
            Worker {
                storage: self,
                function,
                ports,
                roots: [Owned::array_init(|| None)?, Owned::array_init(|| None)?],
                address_busy: core::cell::Cell::new(false),
            },
            TaskDeadline::new()?,
        ))?;
        if let Some(parent) = boot_hub
            && let Binding::Hub(hub) = parent.binding()
        {
            // The boot scan retains the live hub and child slots. Seed
            // the worker with that parent instead of resetting the bus.
            let mut connection = Connection::empty();
            connection.port = Some(parent);
            connection.hub = Some(HubState::new(hub)?);
            connection.observed = true;
            *worker.0.root_entry(parent.number) = Some(Shared::new(connection)?);
        }
        let token = worker.as_ptr() as u64;
        let task = crate::task::construct_worker_with_argument(run as *const () as u64, token)?;

        let media_task = crate::task::construct_worker_with_argument(
            run_media as *const () as u64,
            media.as_ptr() as u64,
        )
        .inspect_err(|_| {
            // SAFETY: neither task has been published. We still own both arguments.
            unsafe { crate::task::discard(task) };
        })?;
        core::mem::forget(worker);
        core::mem::forget(media);
        // SAFETY: each private task receives its own retained argument.
        unsafe {
            crate::task::publish_worker(task);
            crate::task::publish_worker(media_task);
        }
        Ok(())
    }

    fn attach_disk(
        &'static self,
        online: &mut Online,
        port: Port,
        transport: bot::Disk,
    ) -> Result<(), Error> {
        let identity = Strong::new(Attachment {
            host: self,
            port,
            geometry: transport.geometry(),
            serial: crate::vfs::Sleeping::new(()),
            statistics: Statistics::new(),
        })?;
        let mut entry = Owned::new(Attached {
            identity,
            transport: Some(transport),
            next: None,
        })?;
        entry.next = online.attachments.take();
        online.attachments = Some(entry);
        Ok(())
    }

    fn stop_failed_host(&self, live: &mut Option<Online>, error: Error) {
        if let Some(mut removed) = live.take() {
            crate::block::lost(self, "USB host failure");
            crate::klog::public!("USB: retiring controller ({error:?})");
            let _ = removed.host.stop();
            self.signal_suspend_worker(true);
        }
    }
}

impl Attachment {
    fn io(
        &self,
        operation: &'static str,
        exchange: impl FnOnce(&mut crate::usb::xhci::Pipe<'_>, &mut bot::Disk) -> Result<(), IoError>,
    ) -> Result<(), IoError> {
        let rejected = |error| IoError::Local(WriteError::NotSubmitted(error));
        let queued = crate::process::now();
        // Lock order is device then controller. Removal never waits for
        // this lock while holding the controller.
        let _serial = crate::block::lock_controller(&self.serial).map_err(|error| {
            WriteError::NotSubmitted(if error == FsError::NoMemory {
                BlockError::Exhausted
            } else {
                BlockError::Cancelled
            })
        })?;
        let mut live = crate::block::lock_controller(&self.host.online).map_err(|error| {
            rejected(if error == FsError::NoMemory {
                BlockError::Exhausted
            } else {
                BlockError::Cancelled
            })
        })?;
        let online = live
            .as_mut()
            .ok_or_else(|| rejected(BlockError::DeviceLost))?;
        crate::usb::xhci::trace_queue(operation, queued);
        if !online.host.selective_port_present(self.port) {
            return Err(rejected(BlockError::DeviceLost));
        }
        // Keep the attachment visible to the hotplug worker throughout I/O.
        // Revalidate the identity before publishing the updated tag sequence.
        let mut disk = online
            .attachment(self.port.path)
            .as_ref()
            .filter(|entry| core::ptr::eq(&*entry.identity, self))
            .and_then(|entry| entry.transport.clone())
            .ok_or_else(|| rejected(BlockError::DeviceLost))?;
        let timer = TaskDeadline::new().map_err(|_| rejected(BlockError::Exhausted))?;
        if cancelled() {
            return Err(rejected(BlockError::Cancelled));
        }
        let mut pipe = crate::usb::xhci::Pipe::runtime(&self.host.online, live, self.port, &timer);
        let result = exchange(&mut pipe, &mut disk);
        let (mut live, recovered) = self
            .host
            .finish_io(pipe, self.port, operation, &result, &timer);
        let lost = || WriteError::MayHaveWritten(BlockError::DeviceLost);
        let online = live.as_mut().ok_or_else(lost)?;
        let entry = online
            .attachment(self.port.path)
            .as_mut()
            .filter(|entry| core::ptr::eq(&*entry.identity, self))
            .ok_or_else(lost)?;
        entry.transport = Some(disk);
        if let Err(IoError::Command(error)) = &result {
            crate::klog::public!(
                "USB storage port {}: {operation} failed ({error:x?})",
                self.port.path
            );
        }
        if matches!(
            result,
            Err(IoError::Command(bot::CommandError::Transport(_)))
        ) {
            crate::klog::public!(
                "USB: storage transport interrupted on port {}",
                self.port.path
            );
            if recovered {
                return result;
            }
            online
                .attachment(self.port.path)
                .as_mut()
                .unwrap()
                .transport = None;
        }
        result
    }
}

// Bound one BOT command to 64 KiB. Reuse the slot's existing DMA
// pages, preserving the transfer deadline and port checks on every TD.
const BOT_PAGES: usize = 16;

impl Device for Attachment {
    fn media(&self) -> Media {
        Media::Removable
    }
    fn statistics(&self) -> Option<[u64; 4]> {
        self.statistics.sample()
    }
    fn geometry(&self) -> Geometry {
        self.geometry
    }

    fn read(&self, first: u64, dest: &mut [u8]) -> Result<(), BlockError> {
        self.geometry.sector(first, dest.len())?;
        self.io("read", |pipe, disk| read_blocks(pipe, disk, first, dest))
            .map_err(IoError::cause)?;
        self.statistics.complete(false, dest.len());
        Ok(())
    }

    fn write(&self, first: u64, src: &[u8]) -> Result<(), WriteError> {
        self.geometry
            .sector(first, src.len())
            .map_err(WriteError::NotSubmitted)?;
        self.io("write", |pipe, disk| write_blocks(pipe, disk, first, src))
            .map_err(IoError::write_error)?;
        self.statistics.complete(true, src.len());
        Ok(())
    }

    fn read_batch(&self, mut first: u64, dest: &mut [&mut [u8]]) -> Result<(), BlockError> {
        for chunk in dest.chunks_mut(BOT_PAGES) {
            let size = chunk.iter().try_fold(0usize, |n, b| {
                n.checked_add(b.len()).ok_or(BlockError::Overflow)
            })?;
            self.geometry.sector(first, size)?;
            if chunk.iter().any(|b| b.len() != super::PAGE as usize) {
                for b in chunk {
                    self.read(first, b)?;
                    first += b.len() as u64 / u64::from(self.geometry.logical_size);
                }
                continue;
            }
            self.io("read", |pipe, disk| {
                if bot::Bulk::streamed(pipe) {
                    let mut pos = first;
                    for b in chunk {
                        read_blocks(pipe, disk, pos, b)?;
                        pos += b.len() as u64 / u64::from(self.geometry.logical_size);
                    }
                    return Ok(());
                }
                let cdb = disk.cdb(0x28, first, size)?;
                disk.run(pipe, &cdb, bot::Data::ReadPages(&mut &mut *chunk))?;
                Ok(())
            })
            .map_err(IoError::cause)?;
            self.statistics.complete(false, size);
            first += size as u64 / u64::from(self.geometry.logical_size);
        }
        Ok(())
    }

    fn write_batch(&self, mut first: u64, src: &[&mut [u8]]) -> Result<(), WriteError> {
        let mut submitted = false;
        for chunk in src.chunks(BOT_PAGES) {
            let classify = |e: WriteError| {
                if submitted {
                    WriteError::MayHaveWritten(e.cause())
                } else {
                    e
                }
            };
            if chunk.iter().any(|b| b.len() != super::PAGE as usize) {
                for b in chunk {
                    self.write(first, b).map_err(|e| {
                        if submitted {
                            WriteError::MayHaveWritten(e.cause())
                        } else {
                            e
                        }
                    })?;
                    submitted = true;
                    first += b.len() as u64 / u64::from(self.geometry.logical_size);
                }
                continue;
            }
            let size = chunk.len() * super::PAGE as usize;
            self.geometry
                .sector(first, size)
                .map_err(|e| classify(WriteError::NotSubmitted(e)))?;
            self.io("write", |pipe, disk| {
                if bot::Bulk::streamed(pipe) {
                    let mut pos = first;
                    for (i, b) in chunk.iter().enumerate() {
                        write_blocks(pipe, disk, pos, b).map_err(|e| {
                            if i == 0 {
                                e
                            } else {
                                IoError::Local(WriteError::MayHaveWritten(e.cause()))
                            }
                        })?;
                        pos += b.len() as u64 / u64::from(self.geometry.logical_size);
                    }
                    return Ok(());
                }
                let cdb = disk.cdb(0x2a, first, size)?;
                disk.run(pipe, &cdb, bot::Data::WritePages(chunk))?;
                Ok(())
            })
            .map_err(|e| classify(e.write_error()))?;
            submitted = true;
            self.statistics.complete(true, size);
            first += size as u64 / u64::from(self.geometry.logical_size);
        }
        Ok(())
    }

    fn flush(&self) -> Result<(), BlockError> {
        self.io("flush", flush_disk).map_err(IoError::cause)
    }
}

struct Publication {
    attachment: Strong<Attachment>,
    nodes: Option<admin::Published>,
    next: Option<Owned<Self>>,
}

// A connection owns one slot and retires all of its sources together.
struct InputDevice {
    port: Port,
    sources: [Option<hid::Device>; 2],
}

impl InputDevice {
    fn new(port: Port, interfaces: hid::Interfaces) -> Result<Self, Error> {
        let composite = interfaces.entries.iter().all(Option::is_some);
        let [keyboard, mouse] = interfaces.entries;
        Ok(Self {
            port,
            sources: [
                keyboard
                    .map(|interface| hid::Device::new(port, interface, composite, None))
                    .transpose()?,
                mouse
                    .map(|interface| hid::Device::new(port, interface, composite, interfaces.mouse))
                    .transpose()?,
            ],
        })
    }
}

struct Connection {
    port: Option<Port>,
    observed: bool,
    retries: u8,
    debounce_until: u64,
    reset: Option<PortReset>,
    input: Option<Shared<InputDevice>>,
    hub: Option<Shared<HubState>>,
    probing: bool,
}

// One job per unbound storage slot, protected by the controller gate.
// Only the media worker can transition Ready -> Polling. Removal unlinks
// the job before disabling the slot. A replacement starts in Ready.
pub(super) struct ProbeJob {
    port: Port,
    state: ProbeState,
    next: Option<Owned<Self>>,
}

enum ProbeState {
    Ready(StorageProbe),
    Polling,
    Failed,
}

impl Online {
    fn probe_job(&mut self, path: Path) -> &mut Option<Owned<ProbeJob>> {
        let mut job = &mut self.probes;
        while job.as_ref().is_some_and(|entry| entry.port.path != path) {
            job = &mut job.as_mut().unwrap().next;
        }
        job
    }

    fn remove_probe(&mut self, path: Path) {
        let at = self.probe_job(path);
        if let Some(mut job) = at.take() {
            *at = job.next.take();
        }
    }
}

struct StorageProbe {
    scsi: bot::Probe,
    deadline: u64,
    next_poll: u64,
}

impl Connection {
    fn empty() -> Self {
        Self {
            port: None,
            observed: false,
            retries: 0,
            debounce_until: 0,
            reset: None,
            input: None,
            hub: None,
            probing: false,
        }
    }

    fn resetting(&self) -> bool {
        self.reset.is_some()
            || self
                .hub
                .as_ref()
                .is_some_and(|hub| hub.children.iter().any(Self::resetting))
    }

    fn bind(&mut self, port: Port, online: &mut Online) -> Result<(), Error> {
        let port = port.watch_connection();
        self.port = Some(port);
        match port.binding() {
            Binding::Hid(interfaces) => {
                self.input = Some(Shared::new(InputDevice::new(port, interfaces)?)?);
            }
            Binding::Hub(hub) => {
                self.hub = Some(HubState::new(hub)?);
            }
            Binding::BulkStorage(_) | Binding::Uas(_) => {
                let mut job = Owned::new(ProbeJob {
                    port,
                    state: ProbeState::Ready(StorageProbe {
                        scsi: bot::Probe::default(),
                        deadline: 0,
                        next_poll: 0,
                    }),
                    next: None,
                })?;
                job.next = online.probes.take();
                online.probes = Some(job);
                self.probing = true;
            }
        }
        Ok(())
    }

    // Remove every affected identity and invalidate sleeping I/O before
    // the first Disable Slot can drop the controller gate. An attachment
    // with no transport already gave up its slot, which may be reused.
    fn unpublish(&mut self, admin: &mut Management<'_>) {
        self.reset = None;
        if self.probing {
            admin
                .live_mut()
                .as_mut()
                .unwrap()
                .remove_probe(self.port.unwrap().path);
            self.probing = false;
        }
        if let Some(hub) = &mut self.hub {
            for child in &mut hub.children {
                child.unpublish(admin);
            }
        }
        if let Some(port) = self.port
            && matches!(port.binding(), Binding::BulkStorage(_) | Binding::Uas(_))
        {
            if admin
                .live_mut()
                .as_mut()
                .unwrap()
                .detach(port.path)
                .is_some_and(|entry| entry.transport.is_none())
            {
                self.port = None;
            } else {
                admin.invalidate(port);
            }
        }
    }

    fn release_slots(&mut self, admin: &mut Management<'_>) -> Result<(), Error> {
        if let Some(hub) = &mut self.hub {
            for child in &mut hub.children {
                child.release_slots(admin)?;
            }
        }
        if let Some(port) = self.port.take() {
            admin.release_port(port)?;
        }
        Ok(())
    }

    fn disable(&mut self, admin: &mut Management<'_>) -> Result<(), Error> {
        self.unpublish(admin);
        self.release_slots(admin)
    }
}

struct HubState {
    hub: Hub,
    children: [Connection; ROUTED_PORTS],
    // Bit zero is hub-wide status. Preserve other bits until serviced.
    pending: u16,
}

impl HubState {
    fn new(hub: Hub) -> Result<Shared<Self>, Error> {
        Shared::new(Self {
            hub,
            children: core::array::from_fn(|_| Connection::empty()),
            pending: u16::MAX,
        })
    }
}

enum ServiceError {
    Gone,
    Failed,
}

impl From<Error> for ServiceError {
    fn from(_: Error) -> Self {
        Self::Failed
    }
}

// Split the eight-bit root-port index across allocations that fit a page.
type RootGroup = [Option<Shared<Connection>>; 128];

struct MediaWorker {
    function: Function,
    primary: bool,
    storage: &'static Storage,
    namespace: &'static crate::vfs::Namespace,
    published: Option<Owned<Publication>>,
}

struct Worker {
    function: Function,
    storage: &'static Storage,
    ports: [bool; 256],
    roots: [Owned<RootGroup>; 2],
    // Private to this worker. Serialize use of USB address zero across
    // root ports and hubs without holding the controller gate between ticks.
    address_busy: core::cell::Cell<bool>,
}

impl Worker {
    fn root_entry(&mut self, number: u8) -> &mut Option<Shared<Connection>> {
        let index = usize::from(number);
        &mut self.roots[index / 128][index % 128]
    }

    fn refresh_root(&mut self, number: u8, timer: &TaskDeadline) {
        let path = Path {
            root: number,
            route: 0,
        };
        let storage = self.storage;
        let index = usize::from(number);
        let root = &mut self.roots[index / 128][index % 128];
        let mut retired = None;
        let mut online = storage.manage(timer);
        if online.live().is_none() {
            retired = root.take();
            drop(online);
            drop(retired);
            return;
        };
        let (connected, changed) = online.port_connection(number);
        if let Some(mounted) = online
            .live()
            .as_ref()
            .unwrap()
            .root
            .as_ref()
            .filter(|mounted| mounted.port.number == number)
        {
            if !connected || changed {
                online.forget_subtree(path);
            }
            if mounted.hub.is_some() && (!connected || changed) {
                storage.stop_failed_host(online.live_mut(), Error::Invalid);
                retired = root.take();
                drop(online);
                drop(retired);
            }
            return;
        }
        if connected && !changed && root.as_ref().is_some_and(|root| root.observed) {
            return;
        }
        let result = (|| {
            if changed || !connected {
                retired = root.take();
                if let Some(connection) = &mut retired {
                    connection.disable(&mut online)?;
                }
                online.forget_subtree(path);
                if changed {
                    online.acknowledge_connection(number);
                }
            }
            if connected {
                let connection = match root {
                    Some(conn) => conn,
                    None => root.insert(Shared::new(Connection::empty())?),
                };
                if connection.reset.is_none() && self.address_busy.replace(true) {
                    return Ok(());
                }
                let Some(outcome) = online
                    .poll_root(number, &mut connection.reset)
                    .map_err(EnumerateError::into_error)?
                else {
                    return Ok(());
                };
                match outcome {
                    EnumerateOutcome::Bound(port) => {
                        if let Err(error) =
                            connection.bind(port, online.live_mut().as_mut().unwrap())
                        {
                            connection.disable(&mut online)?;
                            return Err(error);
                        }
                        connection.observed = true;
                        connection.retries = 0;
                    }
                    EnumerateOutcome::Unsupported => {
                        connection.observed = true;
                    }
                    EnumerateOutcome::Transient(error) => {
                        connection.retries = connection.retries.saturating_add(1);
                        if connection.retries >= MAX_ROOT_RETRIES {
                            crate::klog::public!(
                                "USB port {}: enumeration failed after {} attempts ({error:?}); waiting for reconnect",
                                number,
                                connection.retries,
                            );
                            connection.observed = true;
                        }
                    }
                }
            }
            Ok(())
        })();
        if let Err(error) = result
            && error != Error::Exhausted
        {
            storage.stop_failed_host(online.live_mut(), error);
        }
        drop(online);
        drop(retired);
    }

    fn is_boot_hub(live: &Option<Online>, connection: &Connection) -> bool {
        live.as_ref()
            .and_then(|online| online.root.as_ref())
            .and_then(|root| root.hub)
            .zip(connection.port)
            .is_some_and(|(root, port)| root.path == port.path)
    }

    fn disable_connection(
        online: &mut Management<'_>,
        connection: &mut Connection,
    ) -> Result<(), Error> {
        if online.live().is_some() {
            connection.disable(online)?;
        }
        Ok(())
    }

    fn refresh_child_locked(
        &self,
        online: &mut Management<'_>,
        parent: Port,
        state: &mut HubState,
        child: u8,
        timer: &TaskDeadline,
        retired: &mut Option<Connection>,
    ) -> Result<bool, HubFault> {
        let hub = state.hub;
        let connection = &mut state.children[usize::from(child - 1)];
        let Some(path) = parent.path.downstream(child) else {
            return Err(HubFault::Controller(Error::Invalid));
        };
        if !online.selective_port_present(parent) {
            return Err(HubFault::Gone);
        }
        let is_root = online
            .live()
            .as_ref()
            .unwrap()
            .root
            .as_ref()
            .is_some_and(|root| root.port.path == path);
        let host = &mut *online;
        let status = host
            .hub_status(parent, child, Some(timer))
            .map_err(HubFault::Hub)?;
        if is_root {
            // A mounted child keeps its address and identity for the
            // boot lifetime. Losing it requires fencing the host.
            if !status.same_device() {
                host.forget_subtree(path);
                return Err(HubFault::Controller(Error::Invalid));
            }
            host.clear_hub_changes(parent, child, status, Some(timer))
                .map_err(HubFault::Hub)?;
            return Ok(true);
        }
        let replace = status.connection_changed()
            || !status.connected()
            || (connection.port.is_some() && !status.enabled());
        if replace {
            *retired = Some(core::mem::replace(connection, Connection::empty()));
            if let Err(error) = retired.as_mut().unwrap().disable(online) {
                return Err(HubFault::Controller(error));
            }
            online.forget_subtree(path);
        }
        let host = &mut *online;
        // The reset poll owns the change bits until completion.
        if connection.reset.is_none() {
            host.clear_hub_changes(parent, child, status, Some(timer))
                .map_err(HubFault::Hub)?;
        }
        if status.connected() && !connection.observed {
            let now = crate::clock::monotonic_ns().map_err(HubFault::Controller)?;
            if connection.debounce_until == 0 {
                connection.debounce_until = now.saturating_add(100_000_000);
            }
            if now < connection.debounce_until {
                return Ok(false);
            }
            if connection.reset.is_none() && self.address_busy.replace(true) {
                connection.debounce_until = now.saturating_add(10_000_000);
                return Ok(false);
            }
            let Some(outcome) = host
                .poll_child(
                    parent,
                    hub,
                    child,
                    status,
                    Some(timer),
                    &mut connection.reset,
                )
                .map_err(HubFault::from)?
            else {
                connection.debounce_until = crate::process::now().saturating_add(10_000_000);
                return Ok(false);
            };
            match outcome {
                EnumerateOutcome::Bound(port) => {
                    if let Err(error) = connection.bind(port, online.live_mut().as_mut().unwrap()) {
                        if let Err(retire_error) = connection.disable(online) {
                            return Err(HubFault::Controller(retire_error));
                        }
                        return Err(if error == Error::Exhausted {
                            HubFault::Exhausted
                        } else {
                            HubFault::Controller(error)
                        });
                    }
                    connection.observed = true;
                    connection.retries = 0;
                }
                outcome => {
                    // If the downstream port bounced during reset, keep the
                    // pending bit set so the next tick clears and re-debounces it.
                    let after = online
                        .hub_status(parent, child, Some(timer))
                        .map_err(HubFault::Hub)?;
                    if after.connection_changed() {
                        connection.debounce_until = 0;
                        return Ok(false);
                    }
                    if let EnumerateOutcome::Transient(error) = outcome {
                        connection.retries = connection.retries.saturating_add(1);
                        if connection.retries < MAX_ROOT_RETRIES {
                            connection.debounce_until = now.saturating_add(PORT_POLL_NS);
                            return Ok(false);
                        }
                        crate::klog::public!(
                            "USB hub child {path}: enumeration failed after {} attempts ({error:?}); waiting for reconnect",
                            connection.retries,
                        );
                    }
                    connection.observed = true;
                }
            }
        }
        Ok(true)
    }

    fn finish_stopped_hub(&self, path: Path, connection: &mut Connection, error: Error) {
        crate::klog::public!("USB: hub {} stopped ({error:?})", path);
        crate::usb::inventory::remove(self.function.0, Some(path));
        connection.input = None;
        connection.hub = None;
    }

    fn reports(&self, input: &mut InputDevice) -> Result<(), ServiceError> {
        let mut batch = [([0u8; HID_PACKET], 0usize); HID_DEPTH];
        for (channel, source) in input.sources.iter_mut().enumerate() {
            let Some(source) = source else { continue };
            let count = {
                let mut live = self.storage.online.cleanup();
                let online = live.as_mut().ok_or(ServiceError::Gone)?;
                if !online.host.selective_port_present(input.port) {
                    return Err(ServiceError::Gone);
                }
                online.host.read_interrupt_batch(
                    input.port,
                    channel,
                    source.endpoint,
                    HID_DEPTH,
                    &mut batch,
                )?
            };
            let _ = source.publish();
            if count > 0 {
                let now_ns = crate::clock::monotonic_ns().unwrap_or(0);
                source.report_batch(&batch[..count], count >= HID_DEPTH, now_ns);
            }
        }
        Ok(())
    }

    fn retire_failed(&self, connection: &mut Connection, timer: &TaskDeadline) {
        let mut admin = self.storage.manage(timer);
        if let Some(online) = admin.live().as_ref() {
            let boot_hub = online.root.as_ref().and_then(|root| root.hub);
            if boot_hub
                .zip(connection.port)
                .is_some_and(|(root, port)| root.path == port.path)
            {
                self.storage
                    .stop_failed_host(admin.live_mut(), Error::Invalid);
            } else if let Err(error) = connection.disable(&mut admin) {
                self.storage.stop_failed_host(admin.live_mut(), error);
            }
        }
        drop(admin);
        connection.input = None;
        connection.hub = None;
    }

    fn service_input(&self, connection: &mut Connection, timer: &TaskDeadline) -> bool {
        match connection.input.as_mut().map(|input| self.reports(input)) {
            Some(Ok(())) => true,
            Some(Err(error)) => {
                if matches!(error, ServiceError::Gone) {
                    // The root scan will retire the complete changed path.
                    return false;
                }
                if let Some(port) = connection.port {
                    crate::klog::public!("USB HID: retiring failed port {}", port.path);
                    crate::usb::inventory::remove(self.function.0, Some(port.path));
                }
                self.retire_failed(connection, timer);
                false
            }
            None => false,
        }
    }

    fn service_hub(&self, connection: &mut Connection, timer: &TaskDeadline, now: u64) -> bool {
        let Some(state) = connection.hub.as_ref() else {
            return false;
        };
        if now < state.hub.ready_at {
            return true;
        }
        let parent = connection.port.unwrap();
        let hub = state.hub;
        match run_gated_hub_step(
            self.storage.manage(timer),
            connection,
            |live, conn| Self::is_boot_hub(live.live(), conn),
            |live, conn| {
                live.live().as_ref().ok_or(HubFault::Gone)?;
                let host = live;
                if !host.selective_port_present(parent) {
                    return Err(HubFault::Gone);
                }
                let state = conn.hub.as_mut().unwrap();
                let mut bytes = [0; HID_PACKET];
                if let Some(length) = host
                    .read_interrupt(parent, 0, hub.status, 1, &mut bytes)
                    .map_err(HubFault::Hub)?
                {
                    let changes =
                        u16::from_le_bytes([bytes[0], if length > 1 { bytes[1] } else { 0 }]);
                    state.pending |= changes;
                }
                if state.pending & 1 != 0 {
                    host.hub_change(parent, Some(timer))
                        .map_err(HubFault::Hub)?;
                    state.pending &= !1;
                }
                Ok(())
            },
            |live, conn| Self::disable_connection(live, conn),
            |live, error| self.storage.stop_failed_host(live.live_mut(), error),
        ) {
            HubStepResult::Ok(()) => {}
            HubStepResult::Gone => return false,
            HubStepResult::Retry => {}
            HubStepResult::Stopped(error) => {
                self.finish_stopped_hub(parent.path, connection, error);
                return false;
            }
        }
        for child in 1..=hub.ports {
            let bit = 1 << child;
            let index = usize::from(child - 1);
            let needs_refresh = {
                let state = connection.hub.as_ref().unwrap();
                state.pending & bit != 0 && now >= state.children[index].debounce_until
            };
            if needs_refresh {
                let mut retired = None;
                let outcome = run_gated_hub_step(
                    self.storage.manage(timer),
                    connection,
                    |live, conn| Self::is_boot_hub(live.live(), conn),
                    |live, conn| {
                        live.live().as_ref().ok_or(HubFault::Gone)?;
                        self.refresh_child_locked(
                            live,
                            parent,
                            conn.hub.as_mut().unwrap(),
                            child,
                            timer,
                            &mut retired,
                        )
                    },
                    |live, conn| Self::disable_connection(live, conn),
                    |live, error| self.storage.stop_failed_host(live.live_mut(), error),
                );
                // Drop replaced input registrations only after the gate is released.
                drop(retired);
                match outcome {
                    HubStepResult::Ok(true) => connection.hub.as_mut().unwrap().pending &= !bit,
                    HubStepResult::Ok(false) => continue,
                    HubStepResult::Gone => return false,
                    HubStepResult::Retry => {
                        connection.hub.as_mut().unwrap().children[index].debounce_until =
                            now.saturating_add(PORT_POLL_NS);
                        continue;
                    }
                    HubStepResult::Stopped(error) => {
                        self.finish_stopped_hub(parent.path, connection, error);
                        return false;
                    }
                }
            }
            let child_conn = &mut connection.hub.as_mut().unwrap().children[index];
            self.service(child_conn, timer, now);
        }
        true
    }

    fn service(&self, connection: &mut Connection, timer: &TaskDeadline, now: u64) -> bool {
        if connection.hub.is_some() {
            return self.service_hub(connection, timer, now);
        }

        if connection.probing {
            let mut live = self.storage.online.cleanup();
            let Some(online) = live.as_mut() else {
                return false;
            };
            let path = connection.port.unwrap().path;
            match online.probe_job(path).as_ref().map(|job| &job.state) {
                Some(ProbeState::Failed) => {
                    drop(live);
                    self.retire_failed(connection, timer);
                }
                None => connection.probing = false,
                _ => {}
            }
            return false;
        }
        self.service_input(connection, timer)
    }
}

impl MediaWorker {
    fn poll_probe(&self, timer: &TaskDeadline, after: Path) -> Option<Path> {
        let mut live = self.storage.online.cleanup();
        let online = live.as_mut()?;
        let now = crate::process::now();
        let path = core::iter::successors(online.probes.as_deref(), |job| job.next.as_deref())
            .filter(|job| {
                job.port.path > after
                    && matches!(&job.state, ProbeState::Ready(probe) if now >= probe.next_poll)
            })
            .map(|job| job.port.path)
            .min()?;
        let job = online.probe_job(path).as_mut().unwrap();
        let port = job.port;
        let ProbeState::Ready(mut probe) = core::mem::replace(&mut job.state, ProbeState::Polling)
        else {
            unreachable!()
        };
        if probe.next_poll == 0 {
            probe.deadline = now.saturating_add(STORAGE_PROBE_TIMEOUT_NS);
        }
        let poll = if now >= probe.deadline {
            Err(Error::Timeout)
        } else {
            let mut pipe = crate::usb::xhci::Pipe::runtime(&self.storage.online, live, port, timer);
            let result = probe.scsi.poll(&mut pipe);
            if result.is_err() {
                let _ = pipe.mask_failed();
            }
            live = pipe.finish();
            result
        };
        let online = live.as_mut()?;
        // The single media worker cannot have started a replacement job.
        if !online
            .probe_job(path)
            .as_ref()
            .is_some_and(|job| matches!(job.state, ProbeState::Polling))
        {
            return Some(path);
        }
        match poll {
            Ok(None) => {
                if probe.next_poll == 0 {
                    crate::klog::public!("USB storage port {}: waiting for disk readiness", path);
                }
                probe.next_poll = crate::process::now().saturating_add(PORT_POLL_NS);
                online.probe_job(path).as_mut().unwrap().state = ProbeState::Ready(probe);
            }
            result => match result
                .and_then(|disk| self.storage.attach_disk(online, port, disk.unwrap()))
            {
                Ok(()) => online.remove_probe(path),
                Err(error) => {
                    crate::klog::public!(
                        "USB storage port {}: disk probe failed ({error:?})",
                        path
                    );
                    online.probe_job(path).as_mut().unwrap().state = ProbeState::Failed;
                }
            },
        }
        Some(path)
    }

    fn reconcile_publications(&mut self) {
        let mut at = &mut self.published;
        while let Some(entry) = at.as_ref() {
            let current = {
                let mut live = self.storage.online.cleanup();
                live.as_mut()
                    .and_then(|online| online.attachment(entry.attachment.port.path).as_ref())
                    .is_some_and(|current| {
                        current.transport.is_some()
                            && core::ptr::eq(&*current.identity, &*entry.attachment)
                    })
            };
            let nodes = entry.nodes.as_ref().unwrap();
            if current {
                let _ = nodes.clean_expired();
                at = &mut at.as_mut().unwrap().next;
            } else if nodes.remove().is_ok() {
                let mut old = at.take().unwrap();
                *at = old.next.take();
            } else {
                at = &mut at.as_mut().unwrap().next;
            }
        }
        let mut after = Path { root: 0, route: 0 };
        loop {
            let next = {
                let live = self.storage.online.cleanup();
                live.as_ref().and_then(|online| {
                    core::iter::successors(online.attachments.as_deref(), |entry| {
                        entry.next.as_deref()
                    })
                    .filter(|entry| entry.transport.is_some() && entry.identity.port.path > after)
                    .min_by_key(|entry| entry.identity.port.path)
                    .map(|entry| entry.identity.clone())
                })
            };
            let Some(attachment) = next else { break };
            after = attachment.port.path;
            let occupied =
                core::iter::successors(self.published.as_deref(), |entry| entry.next.as_deref())
                    .any(|entry| entry.attachment.port.path == after);
            if !occupied {
                let _ = self.publish(attachment);
            }
        }
    }

    fn publish(&mut self, attachment: Strong<Attachment>) -> Result<(), FsError> {
        // Reserve the list node before making the namespace update.
        let mut entry = Owned::new(Publication {
            attachment,
            nodes: None,
            next: None,
        })?;
        entry.nodes = Some(admin::publish_removable(
            self.namespace,
            self.function,
            entry.attachment.port.path,
            self.primary,
            entry.attachment.clone(),
        )?);
        entry.next = self.published.take();
        self.published = Some(entry);
        Ok(())
    }
}

extern "C" fn run(argument: u64) -> ! {
    // SAFETY: publication transfers one retained Shared argument to this task.
    let mut context = unsafe { Shared::<(Worker, TaskDeadline)>::from_ptr(argument as *mut _) };
    {
        let (worker, timer) = &mut *context;
        let mut next_port_poll = 0;
        loop {
            let now = crate::process::now();
            // A disconnect or hub retirement drops its reset with the
            // connection. Recompute ownership before scheduling new work.
            if worker.address_busy.get() {
                worker.address_busy.set(
                    worker
                        .roots
                        .iter()
                        .any(|group| group.iter().flatten().any(|conn| conn.resetting())),
                );
            }
            let scan = now >= next_port_poll;
            if scan {
                let active = {
                    let mut live = worker.storage.online.cleanup();
                    live.as_mut().is_some_and(|online| {
                        online.host.idle_port_events();
                        true
                    })
                };
                for port in 1..=u8::MAX {
                    if worker.ports[usize::from(port)] {
                        worker.refresh_root(port, timer);
                    }
                }
                if !active {
                    break;
                }
                next_port_poll = crate::process::now().saturating_add(PORT_POLL_NS);
            }
            let mut next = next_port_poll;
            for (group, index) in (1..=usize::from(u8::MAX)).map(|i| (i / 128, i % 128)) {
                if !scan
                    && worker.roots[group][index].as_ref().is_some_and(|conn| {
                        !conn.observed && (conn.reset.is_some() || conn.retries == 0)
                    })
                {
                    worker.refresh_root((group * 128 + index) as u8, timer);
                }
                if let Some(mut connection) = worker.roots[group][index].take() {
                    if worker.service(&mut connection, timer, now) {
                        next = next.min(now.saturating_add(HID_POLL_NS));
                    }
                    worker.roots[group][index] = Some(connection);
                }
            }
            if worker.address_busy.get() {
                next = next.min(now.saturating_add(HID_POLL_NS));
            }
            timer.park_until(next);
        }
    }
    drop(context);
    crate::task::finish_worker()
}

/// SCSI readiness and partition scans can take a full command timeout.
/// Keep that latency off the controller's input and topology worker.
extern "C" fn run_media(argument: u64) -> ! {
    // SAFETY: publication transfers one retained Shared argument to this task.
    let mut context =
        unsafe { Shared::<(MediaWorker, TaskDeadline)>::from_ptr(argument as *mut _) };
    let (worker, timer) = &mut *context;
    loop {
        let mut after = Path { root: 0, route: 0 };
        while let Some(path) = worker.poll_probe(timer, after) {
            after = path;
        }
        worker.reconcile_publications();
        if worker.published.is_none() && worker.storage.online.cleanup().is_none() {
            break;
        }
        timer.park_until(crate::process::now().saturating_add(PORT_POLL_NS));
    }
    drop(context);
    crate::task::finish_worker()
}
