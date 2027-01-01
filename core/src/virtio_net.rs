//! Split queue ownership for the single-descriptor virtio-net profile.
use crate::Error;

pub const HEADER: usize = 12;
pub const FRAME: usize = 1514;
pub const WATCHDOG_NS: u64 = 5_000_000_000;
// A batch fits in one bounded worker pass and both queues cost 38 DMA pages.
pub const DEPTH: usize = 16;

#[derive(Clone, Copy)]
struct Submission {
    bytes: usize,
    deadline: u64,
}

pub struct Ring {
    depth: u16,
    receive: bool,
    posted: u16,
    consumed: u16,
    slots: [Option<Submission>; DEPTH],
}

impl Ring {
    pub fn new(maximum: u16, receive: bool) -> Result<Self, Error> {
        let depth = maximum.min(DEPTH as u16);
        if !depth.is_power_of_two() {
            return Err(Error::Unsupported);
        }
        Ok(Self {
            depth,
            receive,
            posted: 0,
            consumed: 0,
            slots: [None; DEPTH],
        })
    }

    pub fn depth(&self) -> u16 {
        self.depth
    }

    pub fn free(&self) -> u16 {
        self.depth - self.posted.wrapping_sub(self.consumed)
    }

    pub fn next_free(&self) -> Option<usize> {
        self.slots[..usize::from(self.depth)]
            .iter()
            .position(Option::is_none)
    }

    /// Caller has exclusive ownership of the free slot. Return the available
    /// ring offset and the new index to publish after filling it.
    pub fn post(&mut self, id: usize, bytes: usize, now: u64) -> (usize, u16) {
        assert!(id < usize::from(self.depth) && self.slots[id].is_none() && bytes <= FRAME);
        let deadline = if self.receive {
            u64::MAX
        } else {
            now.saturating_add(WATCHDOG_NS)
        };
        self.slots[id] = Some(Submission { bytes, deadline });
        let offset = self.posted % self.depth;
        self.posted = self.posted.wrapping_add(1);
        (usize::from(offset), self.posted)
    }

    pub fn deadline(&self) -> u64 {
        self.slots
            .iter()
            .flatten()
            .map(|s| s.deadline)
            .min()
            .unwrap_or(u64::MAX)
    }

    pub fn used_offset(&self) -> usize {
        usize::from(self.consumed % self.depth)
    }

    pub fn pending(&self, used: u16) -> Result<u16, Error> {
        let n = used.wrapping_sub(self.consumed);
        if n > self.posted.wrapping_sub(self.consumed) {
            return Err(Error::Invalid);
        }
        Ok(n)
    }

    /// Validate before returning CPU ownership. Never repost within a batch,
    /// so a second completion for the same descriptor always fails.
    pub fn complete(&mut self, id: usize, written: usize) -> Result<usize, Error> {
        let slot = self
            .slots
            .get_mut(id)
            .and_then(Option::as_mut)
            .ok_or(Error::Invalid)?;
        let bytes = if self.receive {
            if !(HEADER..=HEADER + slot.bytes).contains(&written) {
                return Err(Error::Invalid);
            }
            written - HEADER
        } else {
            if written != 0 {
                return Err(Error::Invalid);
            }
            slot.bytes
        };
        self.slots[id] = None;
        self.consumed = self.consumed.wrapping_add(1);
        Ok(bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tx_full_wrap_watchdog_and_out_of_order_completion() {
        let mut ring = Ring::new(2, false).unwrap();
        ring.posted = u16::MAX;
        ring.consumed = u16::MAX;
        assert_eq!(ring.post(0, 60, 2), (1, 0));
        assert_eq!(ring.post(1, 80, 5), (0, 1));
        assert_eq!(ring.deadline(), WATCHDOG_NS + 2);
        assert_eq!(ring.next_free(), None);
        assert_eq!(ring.free(), 0);
        assert_eq!(ring.pending(1), Ok(2));
        assert_eq!(ring.pending(2), Err(Error::Invalid));
        assert_eq!(ring.complete(1, 1), Err(Error::Invalid));
        assert_eq!(ring.complete(1, 0), Ok(80));
        assert_eq!(ring.used_offset(), 0);
        assert_eq!(ring.complete(1, 0), Err(Error::Invalid));
        assert_eq!(ring.deadline(), WATCHDOG_NS + 2);
        assert_eq!(ring.complete(0, 0), Ok(60));
        assert_eq!(ring.deadline(), u64::MAX);
        assert_eq!(ring.free(), 2);
    }

    #[test]
    fn rx_rejects_bad_id_and_lengths_without_returning_a_slot() {
        assert!(Ring::new(0, true).is_err());
        assert!(Ring::new(3, true).is_err());
        let mut ring = Ring::new(256, true).unwrap();
        assert_eq!(ring.depth(), DEPTH as u16);
        ring.post(0, FRAME, 0);
        for id in [usize::MAX, DEPTH, 1] {
            assert_eq!(ring.complete(id, HEADER + FRAME), Err(Error::Invalid));
        }
        for len in [0, HEADER - 1, HEADER + FRAME + 1] {
            assert_eq!(ring.complete(0, len), Err(Error::Invalid));
        }
        assert_eq!(ring.pending(1), Ok(1));
        assert_eq!(ring.complete(0, HEADER + FRAME), Ok(FRAME));
        assert_eq!(ring.pending(1), Ok(0));
    }
}
