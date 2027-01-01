use super::*;
use crate::{
    process::TIME,
    task::{CALLER, WAKES},
    virtio_net::WORK,
};
use core::sync::atomic::Ordering::SeqCst;

fn ready() -> Stack {
    let mut s = Stack::new([2, 3, 4, 5, 6, 7]);
    s.v4 = ipv4::tests::resolved();
    s
}

#[test]
fn queued_publication_and_terminal_order() {
    let mut stack = ready();
    stack.carrier(Some(true));
    stack.completed_tx(60);
    stack.receive(&[0; 13], &mut |_| panic!());
    stack.tick(&mut |_| true);
    let mut sample = String::new();
    report(&mut sample).unwrap();
    assert!(sample.contains("192.0.2.42"));
    let session = CALLER.space.login.as_ref().unwrap();
    let submit = |work: fn(), expected| {
        *WORK.lock().unwrap() = Some(work);
        let before = WAKES.load(SeqCst);
        assert_eq!(echo(&CALLER, 0), expected);
        assert!(MAIL.lock().slots.iter().all(Option::is_none));
        assert_eq!(WAKES.load(SeqCst), before + 1);
    };
    submit(
        || {
            let mut stack = ready();
            let mut blocked = false;
            stack.service(None, &mut |_| {
                blocked = true;
                false
            });
            assert!(blocked);
            barrier(|| {
                CALLER
                    .space
                    .login
                    .as_ref()
                    .unwrap()
                    .live
                    .store(false, SeqCst)
            });
            stack.service(None, &mut |_| panic!("TX after logout"));
            stack.service(None, &mut |_| panic!("double submission"));
        },
        Err(-4),
    );
    session.live.store(true, SeqCst);
    submit(
        || {
            let mut stack = ready();
            stack.service(None, &mut |_| false);
            barrier(|| CALLER.cancelled.store(true, SeqCst));
            stack.service(None, &mut |_| panic!("TX after cancellation"));
        },
        Err(-4),
    );
    CALLER.cancelled.store(false, SeqCst);
    submit(
        || {
            let mut stack = ready();
            let mut token = [0; 12];
            stack.service(None, &mut |frame| {
                token.copy_from_slice(&frame[38..]);
                true
            });
            let (dst, src) = {
                let p = MAIL.lock();
                let p = p.slots[0].as_ref().unwrap();
                assert!(p.sent.is_some());
                p.route.unwrap()
            };
            let reply = || {
                Some((
                    false,
                    Reply {
                        src,
                        dst,
                        ttl: 64,
                        token,
                    },
                ))
            };
            stack.service(reply(), &mut |_| panic!());
            stack.service(reply(), &mut |_| panic!());
        },
        Ok(0),
    );
    submit(
        || {
            let mut stack = ready();
            stack.service(None, &mut |_| false);
            TIME.fetch_add(SECOND, SeqCst);
            stack.service(None, &mut |_| panic!("expired TX"));
        },
        Err(-110),
    );
    submit(
        || {
            let mut stack = ready();
            stack.service(None, &mut |_| false);
            stack.fault();
        },
        Err(-100),
    );
}

#[test]
fn rate_is_not_refunded_on_early_completion() {
    for max in [8, 24, 32] {
        let rate = Rate::new();
        for stamp in 0..max {
            let n = rate.next(stamp, max).unwrap();
            rate.0.store(n, SeqCst);
        }
        assert_eq!(rate.next(SECOND - 1, max), Err(-11));
        assert_eq!(rate.next(SECOND, max), Ok(257));
    }
}
