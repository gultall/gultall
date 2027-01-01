//! Drive the kernel mailbox, syscall and both protocol implementations with
//! a fake clock and descriptor sink. The guest suites cover the real scheduler.
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, Ordering::SeqCst},
};

#[path = "../../kernel/src/network/mod.rs"]
mod network;

mod arch {
    pub fn disable() -> u64 {
        0
    }
    pub fn restore(_: u64) {}
    pub fn hardware_entropy() -> Result<[u8; 16], ()> {
        Ok([1; 16])
    }
}
mod process {
    use super::*;
    pub static TIME: AtomicU64 = AtomicU64::new(0);
    pub fn now() -> u64 {
        TIME.load(SeqCst)
    }
}
mod sync {
    pub struct Lock<T>(std::sync::Mutex<T>);
    impl<T> Lock<T> {
        pub const fn new(v: T) -> Self {
            Self(std::sync::Mutex::new(v))
        }
        pub fn lock(&self) -> std::sync::MutexGuard<'_, T> {
            self.0.lock().unwrap()
        }
    }
}
mod shared {
    use super::*;
    pub struct Shared<T>(Arc<T>);
    impl<T> Shared<T> {
        pub fn new(v: T) -> Result<Self, ()> {
            Ok(Self(Arc::new(v)))
        }
    }
    impl<T> Clone for Shared<T> {
        fn clone(&self) -> Self {
            Self(self.0.clone())
        }
    }
    impl<T> std::ops::Deref for Shared<T> {
        type Target = T;
        fn deref(&self) -> &T {
            &self.0
        }
    }
}
mod task {
    use super::*;
    pub struct Session {
        pub id: u64,
        pub echo_rate: network::Rate,
        pub live: AtomicBool,
    }
    impl Session {
        pub fn active(&self) -> bool {
            self.live.load(SeqCst)
        }
        pub fn signed_in(&self) -> bool {
            true
        }
        pub fn maintenance(&self) -> bool {
            false
        }
    }
    pub struct Membership;
    impl Membership {
        pub fn admitted(&self) -> bool {
            true
        }
    }
    pub struct Observation {
        pub pid: u64,
    }
    pub struct Process {
        pub login: Option<Session>,
        pub network_permissions: u64,
        pub echo_rate: network::Rate,
        pub login_links: Membership,
        pub observation: Observation,
    }
    impl Process {
        pub fn resident(&self) -> Result<&Self, ()> {
            Ok(self)
        }
        pub fn read(&self, _: u64, b: &mut [u8]) -> Result<(), ()> {
            b[0] = 1;
            b[4] = 4;
            b[16..20].copy_from_slice(&[192, 0, 2, 1]);
            b[32..36].copy_from_slice(&1000u32.to_ne_bytes());
            Ok(())
        }
        pub fn writable(&self, _: u64, _: u64) -> Result<(), ()> {
            Ok(())
        }
        pub fn write(&self, _: u64, b: &[u8]) -> Result<(), ()> {
            assert_eq!(b[38], 64);
            Ok(())
        }
    }
    pub struct Task {
        pub space: Process,
        pub cancelled: AtomicBool,
    }
    pub static CALLER: Task = Task {
        space: Process {
            login: Some(Session {
                id: 1,
                echo_rate: network::Rate::new(),
                live: AtomicBool::new(true),
            }),
            network_permissions: 1,
            echo_rate: network::Rate::new(),
            login_links: Membership,
            observation: Observation { pid: 1 },
        },
        cancelled: AtomicBool::new(false),
    };
    impl Task {
        pub fn cancellation_requested(&self) -> bool {
            self.cancelled.load(SeqCst)
        }
    }
    pub fn current() -> *mut Task {
        std::ptr::from_ref(&CALLER).cast_mut()
    }
    pub static WAKES: AtomicU64 = AtomicU64::new(0);
    pub struct WakeBatch;
    impl WakeBatch {
        pub fn new() -> Self {
            Self
        }
        pub fn wake(&mut self, p: *mut Task) {
            assert_eq!(p, current());
            WAKES.fetch_add(1, SeqCst);
        }
        pub fn publish(self) {}
    }
    pub fn prepare_park(_: *mut Task) {}
    pub fn park_job_boundary(_: u64) {
        panic!("completion before park was lost")
    }
}

mod virtio_net {
    use super::*;
    // The test runs the worker synchronously at enqueue, before the caller
    // can prepare to park. After completion the second kick must be harmless.
    pub static WORK: Mutex<Option<fn()>> = Mutex::new(None);
    pub fn wake() {
        let work = WORK.lock().unwrap().take();
        if let Some(f) = work {
            f()
        }
    }
}
