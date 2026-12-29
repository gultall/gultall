//! Ownership and failure-containment rules for xHCI slot enumeration,
//! transfer-ring Link TRB chaining, and runtime hub servicing. Kept free of
//! kernel globals so host unit tests can exercise the production state
//! transitions directly.
use gultall_core::Error;

/// xHCI TRB Chain bit (bit 4 of the control dword).
pub(crate) const TRB_CHAIN: u32 = 1 << 4;

/// Advance a single-segment xHCI transfer ring by `descriptors`, staging
/// descriptors `1..` and any wraparound Link TRB before publishing
/// `descriptors[0]`.
///
/// Per xHCI 1.2b §4.11.7.1, a Link TRB sets its Chain bit only when the
/// immediately preceding TRB chains into the next TRB of the same TD. Control
/// Setup, Data, and Status stages are distinct TDs and therefore clear Chain
/// on any intervening Link TRB.
pub(crate) fn submit_ring<T: Copy>(
    cursor: &mut usize,
    cycle: &mut bool,
    entries: usize,
    descriptors: &[T],
    control_of: impl Fn(T) -> u32,
    link_trb: impl Fn(bool) -> T,
    mut write: impl FnMut(usize, bool, T),
) -> usize {
    debug_assert!(!descriptors.is_empty());
    debug_assert!(entries >= 2);
    let first = (*cursor, *cycle);
    let mut last = first.0;
    for (i, &trb) in descriptors.iter().enumerate() {
        let index = *cursor;
        if i != 0 {
            write(index, *cycle, trb);
        }
        last = index;
        *cursor += 1;
        if *cursor + 1 == entries {
            let chained = i + 1 < descriptors.len() && control_of(trb) & TRB_CHAIN != 0;
            write(*cursor, *cycle, link_trb(chained));
            *cursor = 0;
            *cycle = !*cycle;
        }
    }
    write(first.0, first.1, descriptors[0]);
    last
}

/// Outcome of attempting to enumerate one USB port.
/// Distinguishes stable unsupported devices from transient enumeration
/// failures so callers can bound retries without retrying unsupported hardware.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum EnumerateOutcome<T> {
    Bound(T),
    Unsupported,
    Transient(Error),
}

impl<T> EnumerateOutcome<T> {
    pub(crate) fn bound(self) -> Option<T> {
        match self {
            Self::Bound(value) => Some(value),
            Self::Unsupported | Self::Transient(_) => None,
        }
    }
}

/// Error classes for xHCI device enumeration.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum EnumerateError {
    /// Slot or memory exhaustion with no slot left acquired.
    Exhausted,
    /// Communication with an upstream hub failed; the caller must retire the
    /// hub or fence the controller before releasing the controller gate.
    #[cfg(not(feature = "qualification"))]
    Hub(Error),
    /// Slot acquisition or retirement could not be established; the caller
    /// must fence the controller under the original gate.
    Controller(Error),
}

impl EnumerateError {
    pub(crate) fn into_error(self) -> Error {
        match self {
            Self::Exhausted => Error::Exhausted,
            #[cfg(not(feature = "qualification"))]
            Self::Hub(error) => error,
            Self::Controller(error) => error,
        }
    }
}

/// Acquire one xHCI slot, run device enumeration, and guarantee that any
/// failure either disables the slot cleanly or reports `Controller` ownership
/// loss so the caller fences the controller under the original gate.
pub(crate) fn acquire_and_enumerate<H, T>(
    host: &mut H,
    max_slots: u8,
    enable_slot: impl FnOnce(&mut H) -> Result<(u32, u8), Error>,
    enumerate: impl FnOnce(&mut H, u8) -> Result<T, Error>,
    disable_slot: impl FnOnce(&mut H, u8) -> Result<(), Error>,
) -> Result<EnumerateOutcome<(u8, T)>, EnumerateError> {
    let (code, slot) = enable_slot(host).map_err(EnumerateError::Controller)?;
    match code {
        1 => {}
        9 => return Err(EnumerateError::Exhausted), // No Slots Available
        _ => return Err(EnumerateError::Controller(Error::Invalid)),
    }
    if slot == 0 || slot > max_slots {
        return Err(EnumerateError::Controller(Error::Invalid));
    }
    match enumerate(host, slot) {
        Ok(value) => Ok(EnumerateOutcome::Bound((slot, value))),
        Err(error) => {
            disable_slot(host, slot).map_err(EnumerateError::Controller)?;
            match error {
                Error::Exhausted => Err(EnumerateError::Exhausted),
                Error::Unsupported => Ok(EnumerateOutcome::Unsupported),
                other => Ok(EnumerateOutcome::Transient(other)),
            }
        }
    }
}

#[cfg(not(feature = "qualification"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HubFault {
    /// Controller or parent root port is already gone.
    Gone,
    /// Temporary slot or allocation exhaustion with all transfers settled.
    Exhausted,
    /// Hub transfer or status error; settle the hub subtree under the gate.
    Hub(Error),
    /// Controller ownership error; fence the controller under the gate.
    Controller(Error),
}

#[cfg(not(feature = "qualification"))]
impl From<EnumerateError> for HubFault {
    fn from(error: EnumerateError) -> Self {
        match error {
            EnumerateError::Exhausted => Self::Exhausted,
            EnumerateError::Hub(error) => Self::Hub(error),
            EnumerateError::Controller(error) => Self::Controller(error),
        }
    }
}

#[cfg(not(feature = "qualification"))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum HubStepResult<T> {
    Ok(T),
    Gone,
    Retry,
    Stopped(Error),
}

/// Run one hub operation while holding the management gate `gate` by value.
/// Any hub transfer error settles the hub subtree (or fences a boot hub or
/// failed retirement) before `gate` is dropped; any controller ownership error
/// fences the controller immediately before `gate` is dropped. Callers must
/// drop retired input registrations only after this function returns.
#[cfg(not(feature = "qualification"))]
pub(crate) fn run_gated_hub_step<G, S, T>(
    mut gate: G,
    state: &mut S,
    is_boot_hub: impl FnOnce(&G, &S) -> bool,
    step: impl FnOnce(&mut G, &mut S) -> Result<T, HubFault>,
    disable_hub: impl FnOnce(&mut G, &mut S) -> Result<(), Error>,
    fence_host: impl FnOnce(&mut G, Error),
) -> HubStepResult<T> {
    let result = match step(&mut gate, state) {
        Ok(value) => HubStepResult::Ok(value),
        Err(HubFault::Gone) => HubStepResult::Gone,
        Err(HubFault::Exhausted) => HubStepResult::Retry,
        Err(HubFault::Hub(error)) => {
            if is_boot_hub(&gate, state) {
                fence_host(&mut gate, Error::Invalid);
            } else if let Err(retire_error) = disable_hub(&mut gate, state) {
                fence_host(&mut gate, retire_error);
            }
            HubStepResult::Stopped(error)
        }
        Err(HubFault::Controller(error)) => {
            fence_host(&mut gate, error);
            HubStepResult::Stopped(error)
        }
    };
    drop(gate);
    result
}

/// One serialized owner per storage slot. The controller lock protects
/// the generation and the queue, including the transition into a wait.
pub(crate) struct Completions<T, const N: usize> {
    generation: u64,
    parked: bool,
    overflow: bool,
    events: [Option<T>; N],
}

impl<T, const N: usize> Completions<T, N> {
    pub(crate) fn new() -> Self {
        Self {
            generation: 0,
            parked: false,
            overflow: false,
            events: [const { None }; N],
        }
    }

    pub(crate) fn park(&mut self) -> u64 {
        self.parked = true;
        self.generation
    }

    pub(crate) fn is_current(&self, generation: u64) -> bool {
        self.generation == generation && self.parked
    }

    pub(crate) fn resume(&mut self, generation: u64) -> Result<(), Error> {
        // A retired waiter must never disarm the replacement device.
        if !self.is_current(generation) {
            return Err(Error::Invalid);
        }
        self.parked = false;
        if self.overflow {
            return Err(Error::Invalid);
        }
        Ok(())
    }

    pub(crate) fn capture(&mut self, event: T) -> bool {
        if !self.parked {
            return false;
        }
        if let Some(cell) = self.events.iter_mut().find(|cell| cell.is_none()) {
            *cell = Some(event);
        } else {
            self.overflow = true;
        }
        true
    }

    pub(crate) fn pop(&mut self) -> Option<T> {
        let event = self.events.first_mut()?.take()?;
        self.events.rotate_left(1);
        Some(event)
    }

    /// Bar a sleeping request from resuming during Disable Slot. Keep
    /// absorbing events until hardware retirement permits DMA reuse.
    pub(crate) fn invalidate(&mut self) {
        self.generation = self.generation.wrapping_add(1);
        self.parked = true;
    }

    /// Requires successful hardware retirement or endpoint quiescence.
    pub(crate) fn retire(&mut self) {
        *self = Self {
            generation: self.generation.wrapping_add(1),
            ..Self::new()
        };
    }
}

/// One reset occupies USB address zero through the post-reset recovery
/// interval. The worker keeps this state on the connection, never the slot.
pub(crate) enum PortReset {
    Waiting { warm: bool, deadline: u64 },
    Settling { until: u64 },
}

impl PortReset {
    pub(crate) fn start(warm: bool, deadline: u64) -> Self {
        Self::Waiting { warm, deadline }
    }

    /// Detect the reset change before starting the 10 ms interval.
    pub(crate) fn poll(
        &mut self,
        now: u64,
        completed: impl FnOnce(bool) -> bool,
    ) -> Result<bool, Error> {
        match *self {
            Self::Waiting { warm, .. } if completed(warm) => {
                *self = Self::Settling {
                    until: now.saturating_add(10_000_000),
                };
                Ok(false)
            }
            Self::Waiting { deadline, .. } if now >= deadline => Err(Error::Timeout),
            Self::Waiting { .. } => Ok(false),
            Self::Settling { until } => Ok(now >= until),
        }
    }
}

/// One management operation at a time owns the command ring and shared
/// control data page. Every event consumer forwards its completion here.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Destination {
    Command(u64),
    Control(u8),
}

pub(crate) struct ManagementInbox<T> {
    target: Option<Destination>,
    event: Option<T>,
    failed: bool,
}

impl<T> ManagementInbox<T> {
    pub(crate) fn new() -> Self {
        Self {
            target: None,
            event: None,
            failed: false,
        }
    }

    pub(crate) fn begin(&mut self, target: Destination) -> Result<(), Error> {
        if self.failed || self.target.is_some() {
            return Err(Error::Invalid);
        }
        self.target = Some(target);
        Ok(())
    }

    pub(crate) fn route(&mut self, destination: Destination, event: T) {
        if self.target == Some(destination) && self.event.is_none() {
            self.event = Some(event);
        } else if matches!(destination, Destination::Command(_)) {
            // A stale, duplicate or mismatched command implies lost ring ownership.
            self.failed = true;
        }
    }

    pub(crate) fn ready(&self) -> bool {
        self.event.is_some() || self.failed
    }

    pub(crate) fn finish(&mut self) -> Option<T> {
        if matches!(self.target.take(), Some(Destination::Command(_))) && self.event.is_none() {
            // Never wrap onto a command TRB still owned by hardware.
            self.failed = true;
        }
        self.event.take().filter(|_| !self.failed)
    }
}

pub(crate) const STOP_ENDPOINT: u32 = 15;

/// Only a halted endpoint accepts Reset Endpoint. In all three cases
/// configure fresh endpoint contexts before resuming the transport.
pub(crate) fn quiesce_opcode(state: u32) -> Result<Option<u32>, Error> {
    match state {
        1 => Ok(Some(STOP_ENDPOINT)),
        2 => Ok(Some(14)), // Reset Endpoint
        3 => Ok(None),     // Stopped
        _ => Err(Error::Invalid),
    }
}
