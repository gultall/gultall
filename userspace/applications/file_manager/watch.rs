//! Watch only the installed listing's directory. The job borrows the open
//! description from its subscription; cancellation and join precede close.

use super::{
    Window, bytes, view,
    work::{Job, Output, Task},
};
pub(super) use crate::fileops::watch::{Subscription, generation};

const RETRY_NS: u64 = 1_000_000_000;

enum Work {
    Wait,
    Scan(bool),
}

pub(super) struct DirectoryWatch {
    subscription: Option<Subscription>,
    work: Option<(Job, Work)>,
    enabled: bool,
    changed: bool,
    next_attempt: u64,
}

impl DirectoryWatch {
    pub const fn new() -> Self {
        Self {
            subscription: None,
            work: None,
            enabled: false,
            changed: false,
            next_attempt: 0,
        }
    }

    pub fn stop(&mut self) {
        if let Some(subscription) = &self.subscription {
            subscription.cancel();
        }
        drop(self.work.take());
        self.subscription = None;
        self.enabled = false;
    }

    pub fn install(&mut self, subscription: Option<Subscription>) {
        self.stop();
        self.enabled = true;
        self.subscription = subscription;
        self.changed = false;
        self.next_attempt = 0;
    }
}

impl Drop for DirectoryWatch {
    fn drop(&mut self) {
        self.stop();
    }
}

impl Window {
    pub(super) fn idle_for_refresh(&self) -> bool {
        self.page.work.is_none()
            && self.pressed.is_none()
            && self.band.is_none()
            && self.popup.is_none()
            && !self.menu.is_open()
            && !self.page.editing
            && self.address_list.is_none()
            && self.prompt.is_none()
            && self.properties.is_none()
            && self.open_with.is_none()
            && self.transfer_error.is_none()
            && self.action_prompt.is_none()
            && self.drag.hover.is_none()
            && !self.drag.in_progress()
    }

    pub(super) fn watch_directory(&mut self, now: u64) {
        if !self.page.directory_watch.enabled || self.page.trash.is_some() {
            return;
        }
        if let Some(result) = self
            .page
            .directory_watch
            .work
            .as_mut()
            .and_then(|(job, _)| job.take())
        {
            let (_, work) = self.page.directory_watch.work.take().unwrap();
            match (work, result) {
                (Work::Wait, _) => self.page.directory_watch.changed = true,
                (Work::Scan(hidden), Ok(Output::Listing(path, listing, watch)))
                    if *path == *self.directory()
                        && hidden == self.page.hidden
                        && self.idle_for_refresh() =>
                {
                    let notified = self.page.directory_watch.changed;
                    let fallback = watch.is_none();
                    self.page.directory_watch.install(watch);
                    if fallback {
                        self.page.directory_watch.next_attempt = now.saturating_add(RETRY_NS);
                    }
                    if !self.page.listing.same_entries(&listing) {
                        let dirs_changed = !self.page.listing.same_directories(&listing);
                        self.remap_selection(&listing);
                        self.page.top = self.page.top.min(
                            listing
                                .rows
                                .len()
                                .saturating_sub(view::rows(self.size, false)),
                        );
                        self.page.listing = listing;
                        self.last_click = None;
                        if dirs_changed {
                            let _ = self.page.tree.refresh();
                        }
                        self.reset_icons();
                    } else if notified {
                        // Removal and recreation may reuse both the name and inode
                        // before the scan. Retire results from the previous epoch.
                        self.reset_icons();
                    }
                }
                (Work::Scan(_), Err(code)) => {
                    self.page.directory_watch.next_attempt = now.saturating_add(RETRY_NS);
                    self.error = Some(code);
                    self.dirty = true;
                }
                (Work::Scan(_), _) => {
                    self.page.directory_watch.next_attempt = now.saturating_add(RETRY_NS)
                }
            }
        }
        let idle = self.idle_for_refresh();
        let watch = &mut self.page.directory_watch;
        if watch.work.is_some() || now < watch.next_attempt {
            return;
        }
        if !watch.changed
            && let Some(subscription) = &watch.subscription
        {
            match Job::start(
                Task::Watch(subscription.dir.0, subscription.generation),
                self.wake,
            ) {
                Ok(job) => watch.work = Some((job, Work::Wait)),
                Err(_) => watch.next_attempt = now.saturating_add(RETRY_NS),
            }
            return;
        }
        if idle {
            let pending = bytes(&[self.directory()]).and_then(|path| {
                Job::start(
                    Task::Listing {
                        index: None.into(),
                        path,
                        hidden: self.page.hidden,
                        displayed: true,
                        order: self.page.order,
                    },
                    self.wake,
                )
            });
            match pending {
                Ok(job) => {
                    self.page.directory_watch.work = Some((job, Work::Scan(self.page.hidden)))
                }
                Err(_) => self.page.directory_watch.next_attempt = now.saturating_add(RETRY_NS),
            }
            // Unobservable host backends use bounded, asynchronous comparison.
            if self.page.directory_watch.subscription.is_none() {
                self.page.directory_watch.next_attempt = now.saturating_add(RETRY_NS);
            }
        }
    }
}
