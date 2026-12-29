//! Fixed history with absolute cursors. An old cursor never aliases a newer
//! record after wrap. Synchronization and timestamping belong to the producer.
pub struct History<T, const N: usize> {
    slots: [Option<T>; N],
    end: u64,
    first: Option<T>,
}

impl<T: Copy, const N: usize> History<T, N> {
    pub const fn empty() -> Self {
        assert!(N > 0);
        Self {
            slots: [None; N],
            end: 0,
            first: None,
        }
    }

    pub fn push(&mut self, value: T, protect: bool) {
        if protect && self.first.is_none() {
            self.first = Some(value);
        }
        self.slots[(self.end % N as u64) as usize] = Some(value);
        self.end = self.end.saturating_add(1);
    }

    pub fn first(&self) -> Option<T> {
        self.first
    }
    pub fn end(&self) -> u64 {
        self.end
    }
    pub fn oldest(&self) -> u64 {
        self.end.saturating_sub(N as u64)
    }

    pub fn get(&self, index: u64) -> Option<T> {
        if !(self.oldest()..self.end).contains(&index) {
            return None;
        }
        self.slots[(index % N as u64) as usize]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protect_first_across_eviction() {
        let mut history = History::<_, 3>::empty();
        for i in 0..10 {
            history.push(i, i == 2 || i == 6);
        }
        assert_eq!(history.first(), Some(2));
        assert_eq!(history.oldest(), 7);
        assert_eq!(history.get(6), None);
        assert_eq!(history.get(7), Some(7));
        assert_eq!(history.get(9), Some(9));
        assert_eq!(history.get(10), None);
    }
}
