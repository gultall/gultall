//! Per-volume Trash records and recoverable filesystem operations.
use super::meter::Meter;
use super::model::{
    self, checkpoint, child, component, identity, metadata_handle, remove, remove_expected,
    rename_exclusive,
};
use crate::{
    buffer::Buffer,
    desktop::{Handle, Result, status},
    file_actions::{basename, parent},
    fs,
    launcher_descriptor::bytes,
};
use core::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use gultall_syscall as p;

const RECORD: &[u8] = b"Gultall Trash 1\n";
const PRIVATE: [u8; 4] = [15, 0, 0, 0];

pub(crate) struct Entry {
    pub directory: Buffer<u8>,
    pub original: Option<Buffer<u8>>,
    pub kind: u64,
    pub identity: (u64, u64),
}

impl Entry {
    pub fn name(&self) -> &[u8] {
        self.original
            .as_ref()
            .map_or(b"Recovered item", |path| basename(path))
    }

    pub fn same_item(&self, other: &Self) -> bool {
        self.identity == other.identity
            && self.kind == other.kind
            && *self.directory == *other.directory
            && self.original.as_deref() == other.original.as_deref()
    }

    pub fn copy(&self) -> Result<Self> {
        Ok(Self {
            directory: bytes(&[&self.directory])?,
            original: self.original.as_ref().map(|p| bytes(&[p])).transpose()?,
            kind: self.kind,
            identity: self.identity,
        })
    }
}

fn reserve(parent: &[u8], prefix: &[u8]) -> Result<Buffer<u8>> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let stamp = p::monotonic_time();
    loop {
        let key = NEXT.fetch_add(1, Ordering::Relaxed);
        let mut name = [0; 32];
        for (out, nybble) in name.iter_mut().zip((0..32).rev()) {
            let bits = if nybble < 16 { key } else { stamp };
            *out = b"0123456789abcdef"[((bits >> (4 * (nybble % 16))) & 15) as usize];
        }
        let path = child(parent, &bytes(&[prefix, &name])?)?;
        match private_create(&path, p::FS_DIRECTORY, 0) {
            Ok(_) => return Ok(path),
            Err(-17) => continue,
            Err(error) => return Err(error),
        }
    }
}

fn private_create(path: &[u8], flags: u64, rights: u64) -> Result<Handle> {
    let desc = p::FsOpenAclDesc {
        base: p::FsOpenDesc {
            size: size_of::<p::FsOpenAclDesc>() as u64,
            version: 3,
            flags: flags | p::FS_CREATE,
            path: path.as_ptr() as u64,
            path_bytes: path.len() as u64,
            rights,
        },
        authority: 0,
        policy: PRIVATE.as_ptr() as u64,
        policy_bytes: PRIVATE.len() as u64,
    };
    // SAFETY: the descriptor and immutable counted inputs remain readable.
    Handle::new(unsafe { p::fs_open_acl(&desc) })
}

fn output_path(mut fill: impl FnMut(&mut [u8]) -> i64) -> Result<Buffer<u8>> {
    let mut output = Buffer::new();
    let mut size = 256usize;
    loop {
        output.reserve(size)?;
        while output.len() < size {
            output.push(0);
        }
        match status(fill(&mut output)) {
            Ok(count) if count <= size as u64 => {
                output.truncate_bytes(count as usize);
                return Ok(output);
            }
            Ok(_) => return Err(-5),
            Err(-34) => size = size.checked_mul(2).ok_or(-75)?,
            Err(error) => return Err(error),
        }
    }
}

fn mount_for(handle: &Handle) -> Result<Buffer<u8>> {
    output_path(|buffer| {
        let mut info = core::mem::MaybeUninit::<p::StorageInfo>::uninit();
        let d = p::StorageDesc {
            size: size_of::<p::StorageDesc>() as u64,
            version: 1,
            flags: p::STORAGE_MOUNT,
            handle: handle.0,
            result: info.as_mut_ptr() as u64,
            mount_path: buffer.as_mut_ptr() as u64,
            capacity: buffer.len() as u64,
        };
        // SAFETY: separate writable results and read-only descriptor remain live.
        let result = unsafe { p::storage(&d as *const _ as u64) };
        if result < 0 {
            return result;
        }
        // SAFETY: success initializes the record in its entirety.
        unsafe { info.assume_init() }.path_bytes as i64
    })
}

fn relative<'a>(path: &'a [u8], root: &[u8]) -> Option<&'a [u8]> {
    let suffix = path.strip_prefix(root)?;
    if root == b"/" {
        Some(suffix)
    } else {
        suffix.strip_prefix(b"/")
    }
}

pub(crate) enum Move {
    Moved,
    Unavailable(i64),
}

pub(crate) fn move_item(path: &[u8], kind: u64, stop: &AtomicBool) -> Result<Move> {
    let witness = metadata_handle(path, kind)?;
    let logical_parent = fs::open(parent(path), p::FS_DIRECTORY, p::FS_METADATA, None)?;
    let physical = child(&fs::directory_path(&logical_parent)?, basename(path))?;
    let root = mount_for(&witness)?;
    let source = relative(&physical, &root).ok_or(-16)?;
    if source.split(|b| *b == b'/').any(|name| !component(name))
        || source == b".trash"
        || source.starts_with(b".trash/")
    {
        return Err(-22);
    }
    let folder = match Handle::new(p::fs_open_trash(witness.0, true))
        .and_then(|trash| fs::directory_path(&trash))
        .and_then(|trash| reserve(&trash, b"item-"))
    {
        Ok(folder) => folder,
        Err(error) => return Ok(Move::Unavailable(error)),
    };
    let mut started_rename = false;
    let result = (|| {
        let metadata = child(&folder, b"origin")?;
        let data = child(&folder, b"data")?;
        let record = private_create(&metadata, 0, p::FS_WRITE)?;
        model::write(&record, 0, RECORD)?;
        model::write(&record, RECORD.len(), source)?;
        checkpoint(stop)?;
        started_rename = true;
        rename_exclusive(&physical, &data, &witness)
    })();
    match result {
        Err(-5 | -125) if started_rename => Err(-117),
        Err(error) => {
            let _ = clean_record(&folder);
            Err(error)
        }
        Ok(()) => Ok(Move::Moved),
    }
}

fn clean_record(folder: &[u8]) -> Result<()> {
    match remove(&child(folder, b"origin")?, false) {
        Ok(()) | Err(-2) => remove(folder, true),
        Err(error) => Err(error),
    }
}

fn query_mount(device: &Handle) -> Result<Buffer<u8>> {
    output_path(|out| {
        let d = p::DiskRequest {
            size: size_of::<p::DiskRequest>() as u64,
            version: 1,
            flags: 0,
            revision: 0,
            cursor: 0,
            buffer: out.as_mut_ptr() as u64,
            length: out.len() as u64,
        };
        // SAFETY: immutable request and exclusive counted output remain resident.
        unsafe { p::disk_ioctl(device.0, p::DISK_QUERY_MOUNT_PATH, &d) }
    })
}

pub(crate) fn list(stop: &AtomicBool) -> Result<(model::Listing, Buffer<Entry>)> {
    let mut entries = Buffer::new();
    let mut listing = model::Listing::empty();
    for root in [b"/data".as_slice(), b"/"] {
        add_mount(&mut listing, &mut entries, root, stop)?;
    }
    let devices = fs::open(b"/dev", p::FS_DIRECTORY, p::FS_ENUMERATE, None)?;
    let mut names = [0; 255];
    let mut cookie = 0;
    while let Some(node) = fs::enumerate(&devices, cookie, &mut names)? {
        checkpoint(stop)?;
        cookie = node.next_cookie;
        if node.kind != p::FS_DEVICE_KIND {
            continue;
        }
        let path = child(b"/dev", &names[..node.name_bytes as usize])?;
        let mount = fs::open(&path, 0, p::FS_METADATA, None).and_then(|h| query_mount(&h));
        match mount {
            Ok(path) if !matches!(&*path, b"/data" | b"/") => {
                add_mount(&mut listing, &mut entries, &path, stop)?
            }
            Err(error @ (-12 | -125)) => return Err(error),
            _ => {}
        }
    }
    Ok((listing, entries))
}

fn add_mount(
    listing: &mut model::Listing,
    entries: &mut Buffer<Entry>,
    root: &[u8],
    stop: &AtomicBool,
) -> Result<()> {
    let trash = fs::open(root, p::FS_DIRECTORY, p::FS_METADATA, None)
        .and_then(|h| Handle::new(p::fs_open_trash(h.0, false)));
    let trash = match trash {
        Ok(handle) => handle,
        Err(-2 | -13 | -95) => return Ok(()),
        Err(error) => return Err(error),
    };
    let base = fs::directory_path(&trash)?;
    let mut names = [0; 255];
    let mut cookie = 0;
    while let Some(entry) = fs::enumerate(&trash, cookie, &mut names)? {
        checkpoint(stop)?;
        cookie = entry.next_cookie;
        let name = &names[..entry.name_bytes as usize];
        if entry.kind != p::FS_DIRECTORY_KIND || !name.starts_with(b"item-") || !component(name) {
            continue;
        }
        let directory = child(&base, name)?;
        let payload = child(&directory, b"data")?;
        let metadata = match model::kind(&payload).and_then(|kind| model::metadata(&payload, kind))
        {
            Ok(metadata) => metadata,
            Err(-2) => continue,
            Err(error) => return Err(error),
        };
        let record = child(&directory, b"origin")?;
        let record = read_record(&record, root)?;
        let entry = Entry {
            directory,
            original: record,
            kind: metadata.kind,
            identity: identity(&metadata),
        };
        entries.reserve_additional(1)?;
        listing.append(entry.name(), metadata.kind)?;
        entries.push(entry);
    }
    Ok(())
}

fn read_record(record: &[u8], root: &[u8]) -> Result<Option<Buffer<u8>>> {
    let path = match fs::read_regular(record) {
        Ok(path) => path,
        Err(-2 | -13 | -22) => return Ok(None),
        Err(error) => return Err(error),
    };
    let Some(path) = path.strip_prefix(RECORD) else {
        return Ok(None);
    };
    if path != b".trash"
        && !path.starts_with(b".trash/")
        && path.split(|b| *b == b'/').all(component)
    {
        child(root, path).map(Some)
    } else {
        Ok(None)
    }
}

struct Parent {
    path: Buffer<u8>,
    handle: Handle,
    cookie: u64,
}

/// Keep the original inode live from confirmation through the entire scan.
/// A replacement at the same path must never become the deletion target.
pub(crate) struct DeleteTarget {
    pub path: Buffer<u8>,
    kind: u64,
    witness: Handle,
}

impl DeleteTarget {
    pub fn pin(path: Buffer<u8>, kind: u64) -> Result<Self> {
        let witness = metadata_handle(&path, kind)?;
        Ok(Self {
            path,
            kind,
            witness,
        })
    }

    pub fn delete(&self, stop: &AtomicBool, meter: &Meter) -> Result<()> {
        let expected = identity(&fs::stat(&self.witness)?);
        delete_tree_expected(
            &self.path,
            self.kind,
            Some(expected),
            stop,
            Some(meter),
            false,
        )
    }
}

struct Removal {
    path: Buffer<u8>,
    handle: Handle,
    id: (u64, u64),
    directory: bool,
}

// Keep handles until the kernel has checked every membership. A directory
// enters the list only after all its descendants, even across batch boundaries.
fn flush_removals(
    root: &[u8],
    batch: &mut Buffer<Removal>,
    stop: &AtomicBool,
    meter: Option<&Meter>,
) -> Result<()> {
    let mut start = 0;
    while start < batch.len() {
        checkpoint(stop)?;
        let first = &batch[start];
        if let Some(m) = meter {
            m.current(&first.path);
        }
        let mut count = batch.len() - start;
        loop {
            if count == 1 {
                remove_expected(&first.path, first.directory, first.id)?;
                break;
            }
            let mut handles = [0u64; p::FS_REMOVE_BATCH_MAX];
            for (slot, item) in handles.iter_mut().zip(&batch[start..start + count]) {
                *slot = item.handle.0;
            }
            let d = p::FsRemoveBatchDesc {
                size: core::mem::size_of::<p::FsRemoveBatchDesc>() as u64,
                version: 4,
                flags: p::FS_REMOVE_POSTORDER,
                parent: root.as_ptr() as u64,
                parent_bytes: root.len() as u64,
                handles: handles.as_ptr() as u64,
                count: count as u64,
            };
            // SAFETY: the descriptor, root path and pinned handles outlive the call.
            match status(unsafe { p::fs_remove(&d as *const _ as u64) }) {
                Ok(_) => break,
                // Journal capacity or a repeated hard link. Preserve the
                // order of the prefix and never retry ambiguous I/O errors.
                Err(-7 | -95) => count /= 2,
                Err(e) => return Err(e),
            }
        }
        if let Some(m) = meter {
            for _ in 0..count {
                m.complete(0);
            }
        }
        start += count;
    }
    batch.clear();
    Ok(())
}

fn delete_tree_expected(
    path: &[u8],
    kind: u64,
    expected: Option<(u64, u64)>,
    stop: &AtomicBool,
    meter: Option<&Meter>,
    in_trash: bool,
) -> Result<()> {
    let root = metadata_handle(path, kind)?;
    let root_id = identity(&fs::stat(&root)?);
    if expected.is_some_and(|value| value != root_id) {
        return Err(-116);
    }
    let directory = kind == p::FS_DIRECTORY_KIND;
    match remove_expected(path, directory, root_id) {
        Err(-39) if directory => {}
        // Only private staging cleanup may fall back to unconditional removal.
        Err(-95) if expected.is_none() => return remove(path, directory),
        result => return result,
    }
    let open = |path: &[u8]| {
        fs::open(
            path,
            p::FS_DIRECTORY | p::FS_NOFOLLOW,
            p::FS_METADATA | p::FS_ENUMERATE,
            None,
        )
    };
    let mut pending = Buffer::new();
    pending.reserve(1)?;
    pending.push(Parent {
        path: bytes(&[path])?,
        handle: open(path)?,
        cookie: 0,
    });
    if identity(&fs::stat(&pending[0].handle)?) != root_id {
        return Err(-116);
    }
    let mut batch = Buffer::new();
    batch.reserve(p::FS_REMOVE_BATCH_MAX)?;
    let mut names = [0; 255];
    while let Some(dir) = pending.last_mut() {
        checkpoint(stop)?;
        if batch.len() == p::FS_REMOVE_BATCH_MAX {
            flush_removals(path, &mut batch, stop, meter)?;
        }
        let Some(entry) = fs::enumerate(&dir.handle, dir.cookie, &mut names)? else {
            let dir = pending.pop().unwrap();
            let id = identity(&fs::stat(&dir.handle)?);
            if pending.is_empty() {
                flush_removals(path, &mut batch, stop, meter)?;
                checkpoint(stop)?;
                if let Some(m) = meter {
                    m.current(if in_trash { b"Trash" } else { &dir.path });
                }
                // The caller retires the selected root.
                return remove_expected(&dir.path, true, id);
            }
            batch.push(Removal {
                path: dir.path,
                handle: dir.handle,
                id,
                directory: true,
            });
            continue;
        };
        dir.cookie = entry.next_cookie;
        let name = &names[..entry.name_bytes as usize];
        if !component(name) {
            continue;
        }
        let cursor = child(&dir.path, name)?;
        let directory = entry.kind == p::FS_DIRECTORY_KIND;
        let handle = if directory {
            open(&cursor)?
        } else {
            metadata_handle(&cursor, entry.kind)?
        };
        let id = identity(&fs::stat(&handle)?);
        if id.0 != root_id.0 {
            return Err(-16);
        }
        if id.1 != entry.inode {
            return Err(-116);
        }
        if directory {
            pending.reserve_additional(1)?;
            pending.push(Parent {
                path: cursor,
                handle,
                cookie: 0,
            });
        } else {
            batch.push(Removal {
                path: cursor,
                handle,
                id,
                directory: false,
            });
        }
    }
    Ok(())
}

pub(crate) fn delete(entry: &Entry, stop: &AtomicBool, meter: &Meter) -> Result<()> {
    delete_tree_expected(
        &child(&entry.directory, b"data")?,
        entry.kind,
        Some(entry.identity),
        stop,
        Some(meter),
        true,
    )?;
    clean_record(&entry.directory)
}

pub(crate) fn restore(entry: &Entry, directory: Option<&[u8]>, stop: &AtomicBool) -> Result<()> {
    let source = child(&entry.directory, b"data")?;
    let target = if let Some(directory) = directory {
        child(directory, entry.name())?
    } else {
        bytes(&[entry.original.as_deref().ok_or(-2)?])?
    };
    let witness = metadata_handle(&source, entry.kind)?;
    if identity(&fs::stat(&witness)?) != entry.identity {
        return Err(-116);
    }
    match rename_exclusive(&source, &target, &witness) {
        Ok(()) => {
            let _ = clean_record(&entry.directory);
            Ok(())
        }
        Err(-18) => copy_restore(entry, &source, &target, &witness, stop),
        Err(-5 | -125) => Err(-117),
        Err(error) => Err(error),
    }
}

fn copy_restore(
    entry: &Entry,
    source: &[u8],
    target: &[u8],
    witness: &Handle,
    stop: &AtomicBool,
) -> Result<()> {
    let stage = reserve(parent(target), b".restore-")?;
    let data = match child(&stage, b"data") {
        Ok(data) => data,
        Err(error) => {
            let _ = remove(&stage, true);
            return Err(error);
        }
    };
    let mut publishing = false;
    let result = (|| {
        let copied = model::copy_for_restore(source, &data, parent(target), entry.kind, stop)?;
        copied.revalidate()?;
        checkpoint(stop)?;
        if identity(&fs::stat(witness)?) != identity(&model::metadata(source, entry.kind)?) {
            return Err(-116);
        }
        let staged = metadata_handle(&data, entry.kind)?;
        publishing = true;
        rename_exclusive(&data, target, &staged)?;
        Ok(copied)
    })();
    let copied = match result {
        Ok(copied) => copied,
        Err(-5 | -125) if publishing => return Err(-117),
        Err(error) => {
            let _ = delete_tree_expected(
                &data,
                entry.kind,
                None,
                &AtomicBool::new(false),
                None,
                false,
            );
            let _ = remove(&stage, true);
            return Err(error);
        }
    };
    let _ = remove(&stage, true);
    // Publication is durable on native ext4. A later deletion failure is
    // reported separately so callers do not offer to restore a second copy.
    copied.remove(stop).map_err(|_| -117)?;
    let _ = clean_record(&entry.directory);
    Ok(())
}
