//! Coordinate managed writes within one application, including aliases of
//! the same file. Hold a claim across I/O, never the registry lock.
use super::{Buffer, Handle, Result, fs, meter::Slot, model};
use core::sync::atomic::AtomicBool;

type Identity = (u64, u64);
static WRITERS: Slot<Buffer<Identity>> = Slot::new(Buffer::new());

pub(super) struct Writer(Identity);

impl Writer {
    pub(super) fn claim(id: Identity) -> Result<Self> {
        let mut spare = Buffer::new();
        loop {
            let grow = WRITERS.access(|active| {
                if active.contains(&id) {
                    return Err(-16);
                }
                if active.len() == active.capacity() {
                    if spare.capacity() <= active.len() {
                        return Ok(Some(active.len() + 1));
                    }
                    for &item in active.iter() {
                        spare.push(item);
                    }
                    core::mem::swap(active, &mut spare);
                }
                active.push(id);
                Ok(None)
            })?;
            let Some(size) = grow else {
                return Ok(Self(id));
            };
            spare.reserve(size)?;
        }
    }

    // A new file becomes visible just before we can claim its inode. Never
    // write over a competing output that won that race and already finished.
    pub fn created(file: &Handle, target: &[u8]) -> Result<Self> {
        let writer = Self::claim(model::identity(&fs::stat(file)?))?;
        if fs::stat(file)?.bytes != 0
            || model::identity(&model::metadata(target, super::p::FS_FILE_KIND)?) != writer.0
        {
            return Err(-116);
        }
        Ok(writer)
    }

    // Wait only after approval, without holding another output or blocking
    // the browser. The caller rechecks the pinned target before truncation.
    pub fn approved(file: &Handle, stop: &AtomicBool) -> Result<Self> {
        let id = model::identity(&fs::stat(file)?);
        loop {
            model::checkpoint(stop)?;
            match Self::claim(id) {
                Err(-16) => crate::desktop::sleep(crate::desktop::TICK)?,
                result => return result,
            }
        }
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        WRITERS.access(|active| {
            let index = active.iter().position(|id| *id == self.0).unwrap();
            active.swap_remove(index);
        });
    }
}

#[cfg(test)]
#[test]
fn writers_exclude_only_the_same_file_until_release() {
    let held = Writer::claim((1, 42)).unwrap();
    let _other_file = Writer::claim((1, 43)).unwrap();
    let _other_volume = Writer::claim((2, 42)).unwrap();
    std::thread::spawn(|| assert!(matches!(Writer::claim((1, 42)), Err(-16))))
        .join()
        .unwrap();
    drop(held);
    assert!(Writer::claim((1, 42)).is_ok());
}
