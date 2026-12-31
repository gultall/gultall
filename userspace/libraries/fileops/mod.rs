//! Process-local managed file operations. The worker needs no desktop client.
//! Link the optional progress module to share a window between UI threads.
use crate::{
    buffer::Buffer,
    desktop::{Handle, Result},
    file_actions::{self, basename, parent},
    fs,
    launcher_descriptor::{append, bytes},
};
use gultall_syscall as p;
use model::Listing;
pub(crate) mod archive;
pub(crate) mod meter;
pub(crate) mod model;
pub(crate) mod trash;
pub(crate) mod watch;
pub(crate) mod work;
mod writer;
pub(crate) struct Transfer {
    pub(crate) source: Buffer<u8>,
    pub(crate) destination: Buffer<u8>,
    pub(crate) kind: u64,
    pub(crate) moving: bool,
    pub(crate) claimed: bool,
}

pub(crate) struct QueuedTransfer {
    pub(crate) guard: Option<model::TransferGuard>,
    pub(crate) source: Buffer<u8>,
    pub(crate) destination: Buffer<u8>,
    pub(crate) expected_kind: Option<u64>,
    pub(crate) moving: bool,
    pub(crate) claimed: bool,
}

// Preserve selection order, per-batch conflict decisions and cumulative
// progress. The caller decides when to resume after reporting a failed item.
pub(crate) struct Queue {
    pending: Buffer<QueuedTransfer>,
    previous: Option<meter::Counts>,
    pub(crate) default: Option<work::ChoiceOnConflict>,
}
impl Queue {
    pub fn new(mut pending: Buffer<QueuedTransfer>) -> Self {
        pending.reverse();
        Self {
            pending,
            previous: None,
            default: None,
        }
    }
    pub fn is_empty(&self) -> bool {
        self.pending.is_empty()
    }
    pub fn clear(&mut self) {
        *self = Self::new(Buffer::new());
    }
    pub fn completed(&mut self, counts: Option<meter::Counts>) {
        self.previous = counts.filter(|_| !self.pending.is_empty());
    }
    pub fn next(&mut self) -> Option<(Transfer, Result<work::Operation>)> {
        let item = self.pending.pop()?;
        let transfer = Transfer {
            source: item.source,
            destination: item.destination,
            kind: item.expected_kind.unwrap_or_default(),
            moving: item.moving,
            claimed: item.claimed,
        };
        let request = self.request(&transfer, item.guard);
        Some((transfer, request))
    }
    pub fn request(
        &mut self,
        transfer: &Transfer,
        guard: Option<model::TransferGuard>,
    ) -> Result<work::Operation> {
        Ok(work::Operation::Transfer {
            plan: meter::Plan::new(self.previous.take(), &self.pending),
            source: bytes(&[&transfer.source])?,
            destination: bytes(&[&transfer.destination])?,
            kind: transfer.kind,
            moving: transfer.moving,
            default: self.default,
            guard,
        })
    }
}
