use crate::desktop::{Handle, Result, status};
use gultall_syscall as p;
pub(crate) struct Subscription {
    pub dir: Handle,
    pub generation: u64,
}

pub(crate) fn generation(dir: u64, since: u64) -> Result<u64> {
    let mut output = 0;
    let d = p::FsDirectoryWatchDesc {
        size: size_of::<p::FsDirectoryWatchDesc>() as u64,
        version: 4,
        flags: 0,
        handle: dir,
        output: &mut output as *mut u64 as u64,
        since,
    };
    // SAFETY: descriptor and exclusively owned output remain resident until return.
    status(unsafe { p::fs_stat(&d as *const _ as u64) })?;
    Ok(output)
}

impl Subscription {
    pub(crate) fn cancel(&self) {
        let d = p::FsDirectoryWatchDesc {
            size: size_of::<p::FsDirectoryWatchDesc>() as u64,
            version: 4,
            flags: p::FS_DIRECTORY_WATCH_CANCEL,
            handle: self.dir.0,
            output: 0,
            since: 0,
        };
        // SAFETY: descriptor remains readable, and cancellation uses no output.
        let _ = unsafe { p::fs_stat(&d as *const _ as u64) };
    }
}
