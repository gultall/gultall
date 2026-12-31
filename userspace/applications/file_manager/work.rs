//! A worker owns its input and publishes its result once. The window
//! requests cancellation and joins before releasing storage. Filesystem
//! work runs outside the desktop lock.
use super::{
    icons::{self, Choice, Thumb},
    model::{self, Listing},
    trash,
};
pub(super) use crate::fileops::work::{ChoiceOnConflict, Conflict};
use crate::{
    buffer::Buffer,
    desktop::Result,
    fileops::work::{Context, Operation, Outcome, Request},
};
pub(super) type Job = crate::fileops::work::Job<Task>;

pub(super) enum Task {
    Operation(Operation),
    Listing {
        index: core::cell::Cell<Option<super::archive::Index>>,
        path: Buffer<u8>,
        hidden: bool,
        displayed: bool,
        order: model::Order,
    },
    Watch(u64, u64),
    TreeListing(Buffer<u8>, bool),
    Registry(Option<Buffer<u8>>, bool),
    File(Buffer<u8>, Option<Buffer<u8>>),
    Preview(crate::thumbnail::Request),
    ClearCache(Buffer<u8>, usize),
    Choice(Buffer<u8>),
    Global(Buffer<u8>),
    Local(Buffer<u8>, Buffer<u8>),
    TrashList,
    DesktopLink(
        Buffer<u8>,
        Buffer<u8>,
        Buffer<u8>,
        crate::desktop_geometry::Point,
        crate::desktop_geometry::Point,
    ),
}

pub(super) enum Output {
    Listing(Buffer<u8>, Listing, Option<super::watch::Subscription>),
    Extracted(bool),
    DirectoryChanged,
    TreeListing(Listing),
    Choice(Choice),
    Registry(crate::associations::Registry, Buffer<super::GlobalIcon>),
    Icon(Thumb),
    Preview(crate::thumbnail::Preview),
    Transfer,
    TrashUnavailable(i64),
    TrashList(Listing, Buffer<trash::Entry>),
}

impl Request for Task {
    type Output = Output;
    fn prepare(&self, meter: &crate::fileops::meter::Meter) {
        if let Task::Operation(op) = self {
            op.prepare(meter);
        }
    }
    fn run(&self, shared: &Context) -> Result<Output> {
        let stop = &shared.stop;
        match self {
            Self::Operation(op) => op.run(shared).map(|result| match result {
                Outcome::Transfer => Output::Transfer,
                Outcome::Extracted(ok) => Output::Extracted(ok),
                Outcome::TrashUnavailable(code) => Output::TrashUnavailable(code),
            }),
            Self::Listing {
                index,
                path,
                hidden,
                displayed,
                order,
            } => Listing::read_resolved(path, *hidden, *displayed, *order, stop)
                .map(|(resolved, listing, watch)| Output::Listing(resolved, listing, watch))
                .or_else(|error| {
                    if *displayed || !matches!(error, -20 | -2 | -22) {
                        return Err(error);
                    }
                    let listing = super::archive::list(
                        path,
                        *hidden,
                        *order,
                        stop,
                        error,
                        index.take(),
                        &shared.decoder,
                    )?;
                    Ok(Output::Listing(
                        crate::launcher_descriptor::bytes(&[path])?,
                        listing,
                        None,
                    ))
                }),
            Self::Watch(directory, since) => {
                super::watch::generation(*directory, *since).map(|_| Output::DirectoryChanged)
            }
            Self::TreeListing(path, hidden) => {
                Listing::directories(path, *hidden, stop).map(Output::TreeListing)
            }
            Self::Registry(home, preload) => {
                let db = crate::associations::Registry::load(home.as_deref())?;
                let mut icons = Buffer::<super::GlobalIcon>::new();
                // One small, bounded gallery warm-up per tab. Unknown IDs still
                // use the normal on-demand path when they become visible.
                if *preload {
                    for kind in db.types.iter().take(32) {
                        model::checkpoint(stop)?;
                        if let Some(id) = db.icon(&kind.mime)
                            && !icons.iter().any(|item| item.id.as_ref() == id)
                            && let Ok(thumbnail) = icons::global(id)
                            && let Ok(key) = crate::launcher_descriptor::bytes(&[id])
                            && icons.reserve_additional(1).is_ok()
                        {
                            icons.push(super::GlobalIcon {
                                id: key,
                                thumbnail: Some(thumbnail),
                            });
                        }
                    }
                }
                Ok(Output::Registry(db, icons))
            }
            Self::File(path, art) => icons::file(path, art.as_deref()),
            Self::Preview(req) => req.run(stop).map(Output::Preview),
            Self::ClearCache(home, slots) => {
                crate::thumbnail::trim(home, *slots, stop).map(|_| Output::Transfer)
            }
            Self::Choice(path) => icons::choice(path).map(Output::Choice),
            Self::Global(id) => icons::global(id).map(Output::Icon),
            Self::Local(path, name) => icons::local(path, name).map(Output::Icon),
            Self::TrashList => {
                trash::list(stop).map(|(listing, entries)| Output::TrashList(listing, entries))
            }
            Self::DesktopLink(home, source, name, point, extent) => {
                model::checkpoint(stop)?;
                crate::desktop_items::add_link(home, source, name, *point, *extent)
                    .map(|()| Output::Transfer)
            }
        }
    }
}
