//! Archive paths are virtual below a regular file. Only this worker translates
//! member names into native destinations. The helper never receives that path.
use super::writer::Writer;
use super::{Buffer, Handle, Listing, Result, bytes, fs, model, p, parent, work::Conflicts};
use core::sync::atomic::{AtomicBool, AtomicU64, Ordering};
#[path = "../document_pipe.rs"]
mod channel;

#[path = "../staged_file.rs"]
mod staged_file;

pub(crate) const BAD: i64 = -74;
const UNSAFE: i64 = -1001;
pub(crate) const QUARANTINE: i64 = -1003;

#[derive(Clone, Copy)]
pub(crate) struct Location {
    pub root: usize,
    identity: (u64, u64),
    revision: Option<u64>,
    pub skipped: bool,
    totals: Option<(u64, u64)>,
}

pub(crate) struct Extraction {
    pub location: Location,
    pub path: Buffer<u8>,
    pub destination: Buffer<u8>,
    // Empty selects the complete archive, even inside a subfolder.
    pub selected: Paths,
}

fn trim_member(mut path: &[u8]) -> &[u8] {
    while let Some(rest) = path.strip_prefix(b"./") {
        path = rest;
    }
    path.strip_suffix(b"/").unwrap_or(path)
}

fn member(path: &[u8]) -> Option<&[u8]> {
    let path = trim_member(path);
    if path.get(1) == Some(&b':')
        || path.contains(&b'\\')
        || !path.split(|&b| b == b'/').all(model::component)
    {
        return None;
    }
    Some(path)
}

fn below<'a>(prefix: &[u8], path: &'a [u8]) -> Option<&'a [u8]> {
    if prefix.is_empty() {
        Some(path)
    } else {
        path.strip_prefix(prefix)?.strip_prefix(b"/")
    }
}

// Match the decoder frame size and a full 16-block native disk batch.
// Headers and payload never overlap because data requires an explicit reply.
const BLOCK: usize = 65536;

struct Reader {
    file: Handle,
    input: Handle,
    output: Handle,
    pending: core::ops::Range<usize>,
    block: Buffer<u8>,
}

impl Reader {
    fn source(path: &[u8]) -> Result<(Handle, Location)> {
        let file = fs::open(
            path,
            p::FS_REGULAR | p::FS_HOSTED_CURSOR,
            p::FS_READ | p::FS_METADATA,
            None,
        )?;
        let stat = fs::stat(&file)?;
        if stat.bytes == 0 {
            return Err(BAD);
        }
        let location = Location {
            root: path.len(),
            identity: model::identity(&stat),
            revision: fs::revision(&file)?.map(|r| r.revision),
            skipped: false,
            totals: Some((0, 0)),
        };
        // Hosted cursors reject FS_NOFOLLOW. Compare the retained file to a
        // no-follow lookup before handing it to the decoder.
        if location.identity != model::identity(&model::metadata(path, p::FS_FILE_KIND)?) {
            return Err(-116);
        }
        Ok((file, location))
    }

    fn start(file: Handle, extract: bool, stop: &AtomicBool, decoder: &AtomicU64) -> Result<Self> {
        let mut block = Buffer::new();
        let capacity = if extract { BLOCK } else { 16384 };
        block.reserve(capacity)?;
        for _ in 0..capacity {
            block.push(0);
        }
        let (input, output) = channel::start(b"/usr/libexec/archive-reader", &file)?;
        // This first word is sent by the private helper before it touches
        // the archive. Each pass (verify or extract) has its own process.
        let mut pid = [0; 8];
        channel::read(&output, &mut pid)?;
        decoder.store(u64::from_le_bytes(pid), Ordering::SeqCst);
        if stop.load(Ordering::SeqCst) {
            return Err(-125);
        }
        channel::write(&input, &[extract as u8])?;
        Ok(Self {
            file,
            input,
            output,
            pending: 0..0,
            block,
        })
    }

    fn read(&mut self, mut dest: &mut [u8]) -> Result<()> {
        while !dest.is_empty() {
            if self.pending.is_empty() {
                let n = fs::read(&self.output, 0, &mut self.block).map_err(|_| BAD)?;
                if n == 0 {
                    return Err(BAD);
                }
                self.pending = 0..n;
            }
            let n = dest.len().min(self.pending.len());
            dest[..n].copy_from_slice(&self.block[self.pending.clone()][..n]);
            self.pending.start += n;
            dest = &mut dest[n..];
        }
        Ok(())
    }

    fn word(&mut self) -> Result<usize> {
        let mut buf = [0; 4];
        self.read(&mut buf)?;
        Ok(u32::from_le_bytes(buf) as usize)
    }

    // LE kind (zero ends), name length, decoded size (MAX if unknown), name.
    // Only extraction requires a reply per header, zero to skip or one to read.
    fn next<'a>(&mut self, buf: &'a mut [u8]) -> Result<Option<(usize, &'a [u8], u64)>> {
        let kind = self.word()?;
        if kind == 0 {
            return Ok(None);
        }
        let name = buf.get_mut(..self.word()?).ok_or(BAD)?;
        let mut size = [0; 8];
        self.read(&mut size)?;
        self.read(name)?;
        Ok(Some((kind, name, u64::from_le_bytes(size))))
    }

    fn skip(&self) -> Result<()> {
        channel::write(&self.input, &[0])
    }

    fn data(
        &mut self,
        stop: &AtomicBool,
        size: u64,
        write: impl FnMut(usize, &[u8]) -> Result<()>,
    ) -> Result<usize> {
        // The decoder waits for this reply before sending any payload.
        if !self.pending.is_empty() {
            return Err(BAD);
        }
        channel::write(&self.input, &[1])?;
        stream(
            &mut self.block,
            stop,
            size,
            |buf| channel::read(&self.output, buf).map_err(|_| BAD),
            write,
        )
    }
}

fn stream(
    block: &mut [u8],
    stop: &AtomicBool,
    size: u64,
    mut read: impl FnMut(&mut [u8]) -> Result<()>,
    mut write: impl FnMut(usize, &[u8]) -> Result<()>,
) -> Result<usize> {
    let mut offset = 0usize;
    loop {
        model::checkpoint(stop)?;
        let mut length = [0; 4];
        read(&mut length)?;
        let n = u32::from_le_bytes(length) as usize;
        if n == 0 {
            if size != u64::MAX && offset as u64 != size {
                return Err(BAD);
            }
            return Ok(offset);
        }
        let end = offset.checked_add(n).ok_or(-75)?;
        if end as u64 > size {
            return Err(BAD);
        }
        let chunk = block.get_mut(..n).ok_or(BAD)?;
        read(chunk)?;
        write(offset, chunk)?;
        offset = end;
    }
}

struct Entry {
    path: core::ops::Range<usize>,
    directory: bool,
}

// Keep names contiguous. A separate Buffer per member costs a mapping each.
pub(crate) struct Paths {
    names: Buffer<u8>,
    entries: Buffer<Entry>,
}

impl Paths {
    pub fn new() -> Self {
        Self {
            names: Buffer::new(),
            entries: Buffer::new(),
        }
    }
    pub fn add(&mut self, name: &[u8], directory: bool) -> Result<()> {
        let start = self.names.len();
        self.names.append(name)?;
        super::append(
            &mut self.entries,
            Entry {
                path: start..self.names.len(),
                directory,
            },
        )
    }
    fn name(&self, e: &Entry) -> &[u8] {
        &self.names[e.path.clone()]
    }
    pub fn sort(&mut self) {
        let names = &self.names;
        self.entries
            .sort_unstable_by(|a, b| names[a.path.clone()].cmp(&names[b.path.clone()]));
    }

    fn children(&self, prefix: &[u8], hidden: bool, stop: &AtomicBool) -> Result<Listing> {
        let mut result = Listing::empty();
        let mut found = prefix.is_empty();
        let mut rest = &self.entries[self.entries.partition_point(|e| self.name(e) < prefix)..];
        while let Some((e, tail)) = rest.split_first() {
            model::checkpoint(stop)?;
            let name = self.name(e);
            if !name.starts_with(prefix) {
                break;
            }
            rest = tail;
            if e.directory && name == prefix {
                found = true;
            }
            let Some(relative) = below(prefix, name) else {
                continue;
            };
            found = true;
            let first = relative.split(|&b| b == b'/').next().ok_or(BAD)?;
            let nested = first.len() != relative.len();
            if nested {
                // Descendants of this implicit directory are contiguous.
                let subtree = &name[..name.len() - relative.len() + first.len() + 1];
                rest = &tail[tail.partition_point(|e| self.name(e).starts_with(subtree))..];
            }
            if hidden || !first.starts_with(b".") {
                result.append(
                    first,
                    if nested || e.directory {
                        p::FS_DIRECTORY_KIND
                    } else {
                        p::FS_FILE_KIND
                    },
                )?;
            }
        }
        if !found {
            return Err(-2);
        }
        Ok(result)
    }
}

pub(crate) struct Index {
    // Keep the inode pinned so that a replacement cannot reuse its identity.
    _source: Handle,
    location: Location,
    paths: Paths,
}

pub(crate) fn list(
    path: &[u8],
    hidden: bool,
    order: model::Order,
    stop: &AtomicBool,
    original: i64,
    cached: Option<Index>,
    decoder: &AtomicU64,
) -> Result<Listing> {
    // Prefer a real directory (including one named *.zip). Only retry after
    // normal directory resolution failed, at a recognized regular ancestor.
    let mut root = path;
    loop {
        if root == b"/" || root.is_empty() {
            return Err(original);
        }
        if super::file_actions::extension(root).is_some_and(|ext| {
            [
                "zip", "zipx", "7z", "rar", "tar", "tgz", "tbz", "tbz2", "txz", "tzst", "tlz4",
                "tlz", "tlzma", "taz", "cab", "iso", "lha", "lzh", "cpio", "ar",
            ]
            .iter()
            .any(|e| ext.eq_ignore_ascii_case(e.as_bytes()))
        }) && model::kind(root) == Ok(p::FS_FILE_KIND)
        {
            break;
        }
        root = parent(root);
    }
    let (file, mut location) = Reader::source(root)?;
    let index = if let Some(index) = cached.filter(|i| {
        location.revision.is_some()
            && i.location.identity == location.identity
            && i.location.revision == location.revision
    }) {
        index
    } else {
        let mut reader = Reader::start(file, false, stop, decoder)?;
        let mut paths = Paths::new();
        let mut buf = [0; 4096];
        while let Some((kind, raw, size)) = reader.next(&mut buf)? {
            model::checkpoint(stop)?;
            if kind == 2 && matches!(raw, b"." | b"./") {
                continue;
            }
            if let Some(name) = member(raw).filter(|_| matches!(kind, 1 | 2)) {
                paths.add(name, kind == 2)?;
                if kind == 1 {
                    location.totals = location.totals.and_then(|(files, bytes)| {
                        (size != u64::MAX).then_some(())?;
                        Some((files + 1, bytes.checked_add(size)?))
                    });
                }
            } else {
                location.skipped = true;
            }
        }
        if fs::revision(&reader.file)?.map(|r| r.revision) != location.revision {
            return Err(-116);
        }
        paths.sort();
        Index {
            _source: reader.file,
            location,
            paths,
        }
    };
    let prefix = path.get(root.len() + 1..).unwrap_or_default();
    let mut result = index.paths.children(prefix, hidden, stop)?;
    result.archive = Some(Location {
        root: root.len(),
        ..index.location
    });
    result.index = Some(index);
    // Sort by exact name before folding implicit directories so collisions
    // cannot hide across the file/directory sort boundary.
    result.sort(model::Order {
        folders: false,
        ..model::Order::default()
    });
    result.merge_directories()?;
    result.sort(order);
    Ok(result)
}

fn ensure_dirs(base: &[u8], name: &[u8], directory: bool) -> Result<Buffer<u8>> {
    let mut path = bytes(&[base])?;
    let mut parts = name.split(|&b| b == b'/').peekable();
    while let Some(part) = parts.next() {
        if !model::component(part) {
            return Err(UNSAFE);
        }
        path = model::child(&path, part)?;
        if directory || parts.peek().is_some() {
            match model::mkdir(&path) {
                Ok(()) => (),
                Err(-17)
                    if model::metadata(&path, p::FS_DIRECTORY_KIND)?.kind
                        == p::FS_DIRECTORY_KIND => {}
                Err(e) => return Err(e),
            }
        }
    }
    Ok(path)
}

// FAT and host shares report zero capacity. The writes remain authoritative
// for those volumes, unknown sizes and writers racing the snapshot.
fn storage(file: &Handle) -> Result<p::StorageInfo> {
    let mut info = p::StorageInfo {
        mount_id: 0,
        backend: 0,
        allocated_bytes: 0,
        total_bytes: 0,
        free_bytes: 0,
        path_bytes: 0,
        volume: [0; 32],
        device: [0; 32],
    };
    let mut path = [0u8; 4096];
    let d = p::StorageDesc {
        size: size_of::<p::StorageDesc>() as u64,
        version: 1,
        flags: p::STORAGE_MOUNT,
        handle: file.0,
        result: &mut info as *mut _ as u64,
        mount_path: path.as_mut_ptr() as u64,
        capacity: path.len() as u64,
    };
    // SAFETY: both outputs are disjoint and live throughout the call.
    crate::desktop::status(unsafe { p::storage(&d as *const _ as u64) })?;
    Ok(info)
}

// Only an exclusively created direct output may be removed on failure.
// A host share can refuse conditional removal. Never unlink by name alone.
struct Direct<'a> {
    _writer: Writer,
    file: Handle,
    cleanup: Option<&'a [u8]>,
}

impl Drop for Direct<'_> {
    fn drop(&mut self) {
        if let Some(path) = self.cleanup {
            staged_file::remove_created(&self.file, path);
        }
    }
}

#[derive(Clone, Copy)]
enum Publication {
    Staged { marked: bool },
    Direct,
}

enum Output<'a> {
    Staged(staged_file::Staged, Option<(u64, u64)>),
    Direct(Direct<'a>),
}

impl<'a> Output<'a> {
    fn open(
        target: &'a [u8],
        witness: Option<&Handle>,
        source: &Handle,
        publication: Publication,
        stop: &AtomicBool,
    ) -> Result<Self> {
        let Publication::Staged { marked } = publication else {
            let (file, writer) = match witness {
                Some(existing) => model::overwrite(target, source, existing, false, stop, None)?,
                None => {
                    let file = fs::open(target, p::FS_CREATE, p::FS_WRITE | p::FS_METADATA, None)?;
                    let writer = Writer::created(&file, target)?;
                    (file, writer)
                }
            };
            return Ok(Self::Direct(Direct {
                _writer: writer,
                file,
                cleanup: witness.is_none().then_some(target),
            }));
        };
        let expected = witness
            .map(fs::stat)
            .transpose()?
            .as_ref()
            .map(model::identity);
        if let Some(id) = expected {
            if id == model::identity(&fs::stat(source)?) {
                return Err(-22);
            }
            let output = fs::open(
                target,
                p::FS_REGULAR | p::FS_NOFOLLOW,
                p::FS_WRITE | p::FS_METADATA,
                None,
            )?;
            if model::identity(&fs::stat(&output)?) != id {
                return Err(-116);
            }
        }
        let temp = staged_file::stage(staged_file::parent(target))?;
        if marked
            || witness
                .map(model::source_quarantined)
                .transpose()?
                .unwrap_or(false)
        {
            model::mark(&temp.file)?;
        }
        Ok(Self::Staged(temp, expected))
    }

    fn file(&self) -> &Handle {
        match self {
            Self::Staged(temp, _) => &temp.file,
            Self::Direct(output) => &output.file,
        }
    }

    fn finish(self, target: &[u8], stop: &AtomicBool) -> Result<()> {
        let sync = p::fsync(self.file().0);
        // The host-share protocol has no fsync operation. Never suppress
        // EIO, ENOSPC or a failed native sync.
        if sync != -95 || matches!(self, Self::Staged(..)) {
            crate::desktop::status(sync)?;
        }
        model::checkpoint(stop)?;
        match self {
            Self::Staged(temp, expected) => {
                model::rename_checked(&temp.path, target, &temp.file, false, expected, true)?;
                temp.published();
            }
            Self::Direct(mut output) => {
                if model::identity(&fs::stat(&output.file)?)
                    != model::identity(&model::metadata(target, p::FS_FILE_KIND)?)
                {
                    return Err(-116);
                }
                output.cleanup = None;
            }
        }
        Ok(())
    }
}

impl Extraction {
    fn relative<'a>(&self, name: &'a [u8]) -> Option<&'a [u8]> {
        if self.selected.entries.is_empty() {
            return Some(name);
        }
        let prefix = self.path.get(self.location.root + 1..).unwrap_or_default();
        let relative = below(prefix, name)?;
        let first = relative.split(|&b| b == b'/').next()?;
        self.selected
            .entries
            .binary_search_by(|s| self.selected.name(s).cmp(first))
            .ok()
            .filter(|&i| first.len() == relative.len() || self.selected.entries[i].directory)
            .map(|_| relative)
    }

    fn reader(&self, stop: &AtomicBool, decoder: &AtomicU64) -> Result<Reader> {
        let source = &self.path[..self.location.root];
        let (file, now) = Reader::source(source)?;
        if now.identity != self.location.identity || now.revision != self.location.revision {
            return Err(-116);
        }
        Reader::start(file, true, stop, decoder)
    }

    // On volumes without native staging, check the selected payloads before
    // truncating anything. A second read keeps memory bounded, even when
    // there is no scratch space on the system disk.
    fn verify(
        &self,
        reader: &mut Reader,
        stop: &AtomicBool,
        conflicts: &Conflicts<'_>,
    ) -> Result<()> {
        let mut buf = [0; 4096];
        let mut bytes = 0u64;
        let mut files = 0;
        let mut last = p::monotonic_time();
        conflicts.progress(true, 0, 0);
        while let Some((kind, raw, size)) = reader.next(&mut buf)? {
            model::checkpoint(stop)?;
            if kind != 1 || member(raw).and_then(|name| self.relative(name)).is_none() {
                reader.skip()?;
                continue;
            }
            conflicts.meter().current(raw);
            reader.data(stop, size, |_, chunk| {
                bytes = bytes.saturating_add(chunk.len() as u64);
                let now = p::monotonic_time();
                if now.saturating_sub(last) >= 100_000_000 {
                    conflicts.progress(true, files, bytes);
                    last = now;
                }
                Ok(())
            })?;
            files += 1;
        }
        conflicts.progress(false, 0, 0);
        Ok(())
    }

    pub fn run(
        &self,
        stop: &AtomicBool,
        decoder: &AtomicU64,
        conflicts: &Conflicts<'_>,
    ) -> Result<bool> {
        if self.selected.entries.is_empty() {
            conflicts.meter().set_total(self.location.totals);
        }
        let dest = fs::open(&self.destination, p::FS_DIRECTORY, p::FS_METADATA, None)?;
        let base = fs::directory_path(&dest)?;
        let volume = storage(&dest)?;
        let mut reader = self.reader(stop, decoder)?;
        let publication = if volume.backend == p::STORAGE_EXT4 {
            Publication::Staged {
                marked: model::source_quarantined(&reader.file)?,
            }
        } else {
            // A direct copy must never silently discard a quarantine mark.
            if model::source_quarantined(&reader.file)? {
                return Err(QUARANTINE);
            }
            self.verify(&mut reader, stop, conflicts)?;
            model::checkpoint(stop)?;
            reader = self.reader(stop, decoder)?;
            if model::source_quarantined(&reader.file)? {
                return Err(QUARANTINE);
            }
            Publication::Direct
        };
        let mut files = 0;
        let mut bytes = 0u64;
        let mut last = p::monotonic_time();
        let mut buf = [0; 4096];
        let mut skipped = false;
        let mut matched = self.selected.entries.is_empty();
        while let Some((kind, raw, size)) = reader.next(&mut buf)? {
            model::checkpoint(stop)?;
            if kind == 2 && matches!(raw, b"." | b"./") {
                reader.skip()?;
                continue;
            }
            let Some(name) = member(raw).filter(|_| matches!(kind, 1 | 2)) else {
                // Use the spelling only for selection accounting. An unsafe
                // pathname must never reach the destination builder.
                skipped |= self.relative(trim_member(raw)).is_some();
                reader.skip()?;
                continue;
            };
            let Some(relative) = self.relative(name) else {
                reader.skip()?;
                continue;
            };
            matched = true;
            conflicts.meter().current(relative);
            if kind == 2 {
                ensure_dirs(&base, relative, true)?;
                reader.skip()?;
                continue;
            }
            let target = ensure_dirs(&base, relative, false)?;
            let witness = match model::metadata_handle(&target, p::FS_FILE_KIND) {
                Err(-2) => None,
                Err(e) => return Err(e),
                Ok(existing) => {
                    let Some(file) = model::approve_existing(
                        name,
                        &target,
                        conflicts,
                        existing,
                        matches!(publication, Publication::Direct),
                    )?
                    else {
                        skipped = true;
                        conflicts.meter().set_total(None);
                        reader.skip()?;
                        continue;
                    };
                    Some(file)
                }
            };
            model::checkpoint(stop)?;
            if fs::directory_path(&dest)?.as_ref() != base.as_ref()
                || fs::revision(&reader.file)?.map(|r| r.revision) != self.location.revision
            {
                return Err(-116);
            }
            ensure_dirs(&base, relative, false)?;
            let parent =
                model::metadata_handle(staged_file::parent(&target), p::FS_DIRECTORY_KIND)?;
            let info = storage(&parent)?;
            if info.mount_id != volume.mount_id {
                return Err(-18);
            }
            if size != u64::MAX && info.total_bytes > 0 && size > info.free_bytes {
                return Err(-28);
            }
            model::checkpoint(stop)?;
            let output = Output::open(&target, witness.as_ref(), &reader.file, publication, stop)?;
            let count = reader.data(stop, size, |offset, chunk| {
                model::write(output.file(), offset, chunk)?;
                let now = p::monotonic_time();
                if now.saturating_sub(last) >= 100_000_000 {
                    conflicts.progress(
                        false,
                        files,
                        bytes.saturating_add((offset + chunk.len()) as u64),
                    );
                    last = now;
                }
                Ok(())
            })?;
            if fs::directory_path(&dest)?.as_ref() != base.as_ref()
                || fs::revision(&reader.file)?.map(|r| r.revision) != self.location.revision
            {
                return Err(-116);
            }
            ensure_dirs(&base, relative, false)?;
            model::checkpoint(stop)?;
            // Staged files are private until publication. Only the final
            // conditional replacement competes with a direct writer.
            let _writer = match (&output, &witness) {
                (Output::Staged(..), Some(existing)) => Some(Writer::approved(existing, stop)?),
                _ => None,
            };
            output.finish(&target, stop)?;
            files += 1;
            bytes = bytes.saturating_add(count as u64);
        }
        model::checkpoint(stop)?;
        if !matched {
            return Err(-116);
        }
        Ok(skipped)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn omissions_are_scoped_to_the_selected_files_and_subtrees() {
        let mut request = Extraction {
            location: Location {
                root: 6,
                identity: (0, 0),
                revision: None,
                skipped: false,
                totals: Some((0, 0)),
            },
            path: bytes(&[b"/a.zip/nested"]).unwrap(),
            destination: Buffer::new(),
            selected: Paths::new(),
        };
        assert!(request.relative(trim_member(b"../escape")).is_some());
        request.selected.add(b"file", false).unwrap();
        request.selected.add(b"dir", true).unwrap();
        request.selected.sort();
        for (raw, included) in [
            ("../escape", false),
            ("/absolute", false),
            ("nested/link", false),
            ("nested/file", true),
            ("nested/file/hidden", false),
            ("./nested/dir/link", true),
            ("nested/dir/../unsafe", true),
            ("nested/directory/link", false),
            ("other/dir/link", false),
        ] {
            assert_eq!(
                request.relative(trim_member(raw.as_bytes())).is_some(),
                included,
                "{raw}"
            );
        }
    }

    #[test]
    fn large_index_groups_implicit_directories() {
        let mut paths = Paths::new();
        for i in 0..70_000 {
            paths.add(format!("dir/{i}").as_bytes(), false).unwrap();
        }
        paths.add(b"dir", true).unwrap();
        paths.add(b"directory/file", false).unwrap();
        paths.sort();
        let stop = AtomicBool::new(false);
        let mut root = paths.children(b"", true, &stop).unwrap();
        root.merge_directories().unwrap();
        assert_eq!(root.rows.len(), 2);
        assert_eq!(root.name(0), b"dir");
        assert_eq!(root.name(1), b"directory");
        assert_eq!(
            paths.children(b"dir", true, &stop).unwrap().rows.len(),
            70_000
        );
    }

    #[test]
    fn stream_past_half_a_gibibyte_with_one_reusable_block() {
        let size = 513usize << 20;
        let mut remaining = size;
        let mut written = 0;
        let result = stream(
            &mut [0; BLOCK],
            &AtomicBool::new(false),
            size as u64,
            |buf| {
                if buf.len() == 4 {
                    buf.copy_from_slice(&(remaining.min(BLOCK) as u32).to_le_bytes());
                } else {
                    remaining -= buf.len();
                }
                Ok(())
            },
            |offset, bytes| {
                assert_eq!(offset, written);
                assert!(bytes.len() <= BLOCK);
                written += bytes.len();
                Ok(())
            },
        );
        assert_eq!(result, Ok(size));
        assert_eq!(written, size);
    }

    #[test]
    fn reject_short_stream_and_cancel_between_blocks() {
        let stop = AtomicBool::new(false);
        assert_eq!(
            stream(
                &mut [0; BLOCK],
                &stop,
                1,
                |buf| {
                    buf.fill(0);
                    Ok(())
                },
                |_, _| unreachable!()
            ),
            Err(BAD)
        );
        let mut calls = 0;
        assert_eq!(
            stream(
                &mut [0; BLOCK],
                &stop,
                u64::MAX,
                |buf| {
                    calls += 1;
                    if calls == 1 {
                        buf.copy_from_slice(&12u32.to_le_bytes());
                    }
                    Ok(())
                },
                |_, _| {
                    stop.store(true, core::sync::atomic::Ordering::Relaxed);
                    Ok(())
                }
            ),
            Err(-125)
        );
        assert_eq!(calls, 2);
    }

    #[test]
    fn directory_prefixes_and_duplicate_names() {
        let mut list = Listing::empty();
        list.append(b"dir", p::FS_DIRECTORY_KIND).unwrap();
        list.append(b"dir", p::FS_DIRECTORY_KIND).unwrap();
        list.append(b"other", p::FS_FILE_KIND).unwrap();
        list.merge_directories().unwrap();
        assert_eq!(list.rows.len(), 2);
        assert_eq!(list.name(1), b"other");
        list.append(b"other", p::FS_DIRECTORY_KIND).unwrap();
        assert_eq!(list.merge_directories(), Err(BAD));
    }

    #[test]
    fn paths_stay_relative() {
        for name in [
            "",
            ".",
            "..",
            "./../a",
            "x/../y",
            "a//b",
            "/top",
            "./C:/file",
            "a\\b",
            "x/./y",
            "a\0b",
        ] {
            assert_eq!(member(name.as_bytes()), None, "{name:?}");
        }
        assert_eq!(member(b"./dir/file"), Some(&b"dir/file"[..]));
        assert_eq!(member(b"dir/"), Some(&b"dir"[..]));
        assert_eq!(below(b"dir", b"directory/file"), None);
        assert_eq!(below(b"dir", b"dir/file"), Some(&b"file"[..]));
    }
}
