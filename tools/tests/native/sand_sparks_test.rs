#![allow(dead_code)] // The native app supplies the view and pointer input.

#[path = "../../../userspace/games/sand_sparks/world.rs"]
mod world;

#[path = "../../../userspace/games/sand_sparks/canvas.rs"]
mod canvas;

use canvas::{Field, Publication, Rect};
use world::{HEIGHT, Kind, Scene, WIDTH, World};

#[test]
fn sparse_frames_and_alternating_spares_match_full_redraws() {
    for (w, h) in [(156, 91), (192, 112), (684, 399)] {
        let canvas = Rect { x: 5, y: 3, w, h };
        let stride = w + 11;
        let mut image = vec![0xdeadbeef; stride * (h + 6)];
        let mut reference = image.clone();
        let mut displayed = image.clone();
        let mut spares = [image.clone(), image.clone()];
        let mut revisions = [None, None];
        let mut retained = Field::new();
        let mut history = Publication::default();
        let mut world = World::blank();
        let mut scratch = [false; WIDTH * HEIGHT];
        for tick in 0..96 {
            match tick {
                0 => {
                    world.place_source((24, 4), Kind::Spring);
                    world.place_source((167, 4), Kind::Vent);
                }
                12 => {
                    world.stamp((8, 14), 0, Kind::Star);
                }
                30 => world.load_scene(Scene::Forest),
                50 => world.load_scene(Scene::Flood),
                75 => world.load_scene(Scene::Volcano),
                _ => {}
            }
            world.step(&mut scratch);
            if tick % 13 == 4 {
                continue;
            } // covered
            let full = tick == 0 || tick == 61;
            let changes = retained.paint(&mut image, stride, canvas, &world, None, full);
            Field::new().paint(&mut reference, stride, canvas, &world, None, true);
            assert!(image == reference, "local frame {tick} at {w}");
            history.add((!full).then_some(changes));
            if tick % 7 == 3 {
                continue;
            } // coalesce while a spare is busy
            let slot = tick % 2;
            let dst = &mut spares[slot];
            if let Some(repair) = history.repair(revisions[slot]) {
                repair.copy(canvas, stride, &image, dst);
            } else {
                dst.copy_from_slice(&image);
            }
            assert!(
                *dst == reference,
                "repaired spare {slot} frame {tick} at {w}"
            );
            // Damage sent to the compositor is relative to the last
            // acknowledged frame, even when this spare was older.
            if let Some(changes) = history.pending() {
                if let Some(rect) = changes.bounds(canvas) {
                    for y in rect.y..rect.y + rect.h {
                        let i = y * stride + rect.x;
                        displayed[i..i + rect.w].copy_from_slice(&image[i..i + rect.w]);
                    }
                }
            } else {
                displayed.copy_from_slice(&image);
            }
            assert!(displayed == reference, "compositor frame {tick} at {w}");
            let revision = tick as u64 + 1;
            history.published(revision);
            revisions[slot] = Some(revision);
        }
    }
}

#[test]
fn unchanged_pixels_need_no_upload_and_brush_damage_includes_the_old_outline() {
    let canvas = Rect {
        x: 0,
        y: 0,
        w: WIDTH,
        h: HEIGHT,
    };
    let mut pixels = vec![0; WIDTH * HEIGHT];
    let mut field = Field::new();
    let mut world = World::blank();
    let mut paint = |world: &World, brush| {
        field
            .paint(&mut pixels, WIDTH, canvas, world, brush, false)
            .bounds(canvas)
    };
    assert_eq!(paint(&world, None), Some(canvas));
    assert_eq!(paint(&world, None), None);
    world.stamp((20, 10), 0, Kind::Stone);
    assert_eq!(
        paint(&world, None),
        Some(Rect {
            x: 16,
            y: 10,
            w: 8,
            h: 1
        })
    );
    assert_eq!(
        paint(&world, Some((0, 0, 2))),
        Some(Rect {
            x: 0,
            y: 0,
            w: 8,
            h: 3
        })
    );
    assert_eq!(
        paint(&world, Some((WIDTH - 1, HEIGHT - 1, 2))),
        Some(canvas)
    );
    assert_eq!(
        paint(&world, None),
        Some(Rect {
            x: WIDTH - 8,
            y: HEIGHT - 3,
            w: 8,
            h: 3
        })
    );
}

#[test]
fn busy_spares_have_a_bounded_retry_and_unknown_images_require_full_repair() {
    let mut history = Publication::default();
    assert!(history.defer(1));
    assert!(history.defer(99_999_999));
    assert!(!history.defer(100_000_001));
    history.published(7);
    assert!(history.defer(100_000_002));
    assert!(history.repair(None).is_none());
    assert!(history.repair(Some(6)).is_none());
    assert!(history.repair(Some(7)).is_some());
    history.add(None);
    assert!(history.repair(Some(7)).is_none());
    history.published(10);
    assert!(history.repair(Some(7)).is_none());
}
