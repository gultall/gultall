//! Shared 14 by 14 command artwork. The destination clips and translates
//! rectangles so the same symbols work on a client surface and shell canvas.
/// Custom artwork uses row-major RGBA8. Alpha below 128 is transparent,
/// matching the binary mask used for disabled artwork.
pub const ART_BYTES: usize = 14 * 14 * 4;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum MenuIcon<'a> {
    Generic,
    Cut,
    Copy,
    Paste,
    Folder,
    New,
    Save,
    Trash,
    Exit,
    Information,
    Settings,
    Undo,
    Pointer,
    TextBox,
    Button,
    Form,
    Module,
    ViewCode,
    ViewDesigner,
    Run,
    Redo,
    SaveAll,
    Stop,
    Pause,
    StepOver,
    StepInto,
    StepOut,
    Custom(&'a [u8; ART_BYTES]),
}

impl MenuIcon<'_> {
    // Stable IDs shared by hosted C forms and tray messages.
    const STANDARD: [Self; 27] = [
        Self::Generic,
        Self::Cut,
        Self::Copy,
        Self::Paste,
        Self::Folder,
        Self::New,
        Self::Save,
        Self::Trash,
        Self::Exit,
        Self::Information,
        Self::Settings,
        Self::Undo,
        Self::Pointer,
        Self::TextBox,
        Self::Button,
        Self::Form,
        Self::Module,
        Self::ViewCode,
        Self::ViewDesigner,
        Self::Run,
        Self::Redo,
        Self::SaveAll,
        Self::Stop,
        Self::Pause,
        Self::StepOver,
        Self::StepInto,
        Self::StepOut,
    ];
    pub fn standard(id: u8) -> Option<Self> {
        Self::STANDARD.get(id as usize).copied()
    }

    pub fn standard_id(self) -> Option<u8> {
        Self::STANDARD
            .iter()
            .position(|&icon| icon == self)
            .map(|id| id as u8)
    }
}

pub fn draw(icon: MenuIcon<'_>, enabled: bool, mut r: impl FnMut(usize, usize, usize, usize, u32)) {
    // Custom art keeps its binary mask. Standard glyphs need interior
    // contrast to distinguish e.g. a text field from a push button.
    let (paper, blue, dark, gold, shadow, plus, run) = if enabled {
        (
            0xe3edf7, 0x70baff, 0x224061, 0xf1bf66, 0xcb9233, 0x46c387, 0x52d494,
        )
    } else {
        (
            0xa5b1c0, 0x8493a5, 0x38485c, 0x94a1b1, 0x617286, 0x617286, 0x8493a5,
        )
    };
    match icon {
        MenuIcon::Custom(pixels) => {
            for (i, &[red, green, blue, alpha]) in pixels.as_chunks::<4>().0.iter().enumerate() {
                if alpha >= 128 {
                    r(
                        i % 14,
                        i / 14,
                        1,
                        1,
                        if enabled {
                            u32::from_be_bytes([0, red, green, blue])
                        } else {
                            0x8493a5
                        },
                    );
                }
            }
        }
        MenuIcon::Cut => {
            for n in 0..9 {
                r(2 + n, 1 + n, 2, 1, paper);
                r(10 - n, 1 + n, 2, 1, paper);
            }
            for x in [1, 8] {
                r(x, 9, 5, 5, blue);
                r(x + 1, 10, 3, 3, dark);
            }
        }
        MenuIcon::Copy => {
            for (x, y) in [(0, 0), (5, 3)] {
                r(x, y, 9, 11, dark);
                r(x + 1, y + 1, 7, 9, paper);
                for row in [3, 5, 7] {
                    r(x + 2, y + row, 5, 1, blue);
                }
            }
        }
        MenuIcon::Paste => {
            r(1, 2, 11, 11, gold);
            r(4, 0, 5, 4, blue);
            r(5, 5, 9, 9, dark);
            r(6, 6, 7, 7, paper);
            for y in [8, 10] {
                r(7, y, 5, 1, blue);
            }
        }
        MenuIcon::Folder => {
            r(0, 1, 6, 4, gold);
            r(0, 3, 13, 9, shadow);
            r(1, 5, 13, 7, gold);
        }
        MenuIcon::New => {
            r(1, 0, 9, 13, paper);
            r(5, 8, 9, 3, plus);
            r(8, 5, 3, 9, plus);
        }
        MenuIcon::Save => {
            r(1, 1, 12, 12, blue);
            r(3, 1, 8, 5, dark);
            r(8, 1, 2, 4, paper);
            r(3, 8, 8, 5, paper);
            r(4, 10, 6, 1, dark);
        }
        MenuIcon::Trash => {
            r(3, 4, 8, 9, paper);
            r(2, 2, 10, 1, paper);
            r(5, 1, 4, 1, paper);
            for x in [5, 8] {
                r(x, 6, 1, 5, dark);
            }
        }
        MenuIcon::Exit => {
            r(1, 0, 7, 14, gold);
            r(3, 2, 5, 10, dark);
            r(5, 6, 9, 2, paper);
            for i in 0..4 {
                r(9 + i, 3 + i, 2, 1, paper);
                r(9 + i, 10 - i, 2, 1, paper);
            }
        }
        MenuIcon::Information => {
            r(2, 1, 10, 12, blue);
            r(1, 3, 12, 8, blue);
            r(6, 3, 2, 2, dark);
            r(6, 6, 2, 5, dark);
        }
        MenuIcon::Settings => {
            for (x, y) in [(4, 2), (8, 6), (2, 10)] {
                r(0, y, 14, 1, paper);
                r(x, y - 1, 4, 3, blue);
            }
        }
        MenuIcon::Undo => {
            for i in 0..5 {
                r(1 + i, 6 - i, 2, 1, blue);
                r(1 + i, 6 + i, 2, 1, blue);
            }
            r(2, 6, 10, 2, blue);
            r(11, 7, 2, 5, blue);
        }
        MenuIcon::Pointer => {
            for i in 0..10 {
                r(2, i, i + 1, 1, paper);
            }
            for i in 0..5 {
                r(2, 9 + i, 5 - i, 1, paper);
                r(6 + i / 2, 9 + i, 2, 1, blue);
            }
        }
        MenuIcon::TextBox => {
            r(0, 2, 14, 10, blue);
            r(1, 3, 12, 8, dark);
            r(3, 4, 5, 1, paper);
            r(5, 5, 1, 4, paper);
            r(3, 9, 5, 1, paper);
            r(10, 3, 1, 8, gold);
        }
        MenuIcon::Button => {
            r(0, 2, 14, 10, paper);
            r(1, 3, 13, 9, dark);
            r(1, 3, 12, 8, blue);
            r(4, 6, 6, 2, dark);
        }
        MenuIcon::Form | MenuIcon::ViewDesigner => {
            r(0, 1, 14, 12, blue);
            r(1, 4, 12, 8, dark);
            r(11, 2, 2, 1, paper);
            if icon == MenuIcon::ViewDesigner {
                for x in [2, 10] {
                    for y in [5, 9] {
                        r(x, y, 2, 2, gold);
                    }
                }
                r(5, 7, 4, 2, paper);
            } else {
                r(2, 5, 10, 2, paper);
                r(7, 8, 5, 3, blue);
            }
        }
        MenuIcon::Module => {
            r(2, 0, 10, 14, paper);
            for row in [2, 4, 8, 10] {
                r(3, row, if row == 4 { 5 } else { 8 }, 1, dark);
            }
            r(6, 6, 5, 1, blue);
        }
        MenuIcon::ViewCode => {
            for i in 0..4 {
                for y in [6 - i, 6 + i] {
                    r(i, y, 2, 1, blue);
                    r(12 - i, y, 2, 1, blue);
                }
            }
            for y in 0..12 {
                r(8 - y / 3, y + 1, 1, 1, gold);
            }
        }
        MenuIcon::Run => {
            for n in 0..6 {
                r(2, n + 1, n * 2 + 1, 1, run);
                r(2, 12 - n, n * 2 + 1, 1, run);
            }
        }
        MenuIcon::Stop => {
            r(1, 1, 12, 12, if enabled { 0xff6068 } else { 0x8493a5 });
        }
        MenuIcon::Pause => {
            for x in [2, 9] {
                r(x, 1, 3, 12, gold);
            }
        }
        MenuIcon::StepOver => {
            // Arc over the current statement.
            r(5, 10, 4, 4, gold);
            r(0, 5, 2, 3, blue);
            r(1, 3, 2, 3, blue);
            r(2, 2, 2, 2, blue);
            r(4, 1, 5, 2, blue);
            r(9, 2, 2, 2, blue);
            r(10, 3, 2, 3, blue);
            for i in 0..3 {
                r(8 + i, 5 + i, 6 - 2 * i, 1, blue);
            }
        }
        MenuIcon::StepInto | MenuIcon::StepOut => {
            let into = icon == MenuIcon::StepInto;
            r(5, if into { 10 } else { 0 }, 4, 4, gold);
            r(6, if into { 0 } else { 7 }, 2, 7, blue);
            for i in 0..4 {
                r(3 + i, if into { 5 + i } else { 8 - i }, 8 - 2 * i, 1, blue);
            }
        }
        MenuIcon::Redo => {
            for i in 0..5 {
                r(11 - i, 6 - i, 2, 1, blue);
                r(11 - i, 6 + i, 2, 1, blue);
            }
            r(2, 6, 10, 2, blue);
            r(1, 7, 2, 5, blue);
        }
        MenuIcon::SaveAll => {
            r(0, 0, 10, 10, paper);
            r(2, 2, 12, 12, dark);
            r(3, 3, 11, 11, blue);
            r(5, 3, 7, 4, dark);
            r(9, 4, 2, 3, paper);
            r(5, 9, 7, 5, paper);
        }
        MenuIcon::Generic => {
            r(1, 1, 12, 12, blue);
            r(2, 4, 10, 8, dark);
            for i in 0..3 {
                r(4 + i, 6 + i, 2, 1, paper);
                r(4 + i, 10 - i, 2, 1, paper);
            }
        }
    }
}

#[cfg(test)]
#[test]
fn custom_art_is_bounded_masked_and_dimmed() {
    let mut pixels = [0; ART_BYTES];
    pixels[..4].copy_from_slice(&[1, 2, 3, 127]);
    pixels[ART_BYTES - 4..].copy_from_slice(&[1, 2, 3, 255]);
    for (enabled, expected) in [(true, 0x010203), (false, 0x8493a5)] {
        let mut calls = 0;
        draw(MenuIcon::Custom(&pixels), enabled, |x, y, w, h, c| {
            assert_eq!((x, y, w, h, c), (13, 13, 1, 1, expected));
            calls += 1;
        });
        assert_eq!(calls, 1);
    }
    assert_eq!(MenuIcon::Custom(&pixels).standard_id(), None);
}

#[test]
fn standard_icons_preserve_ids_clip_and_dim() {
    assert_eq!(MenuIcon::Undo.standard_id(), Some(11));
    assert_eq!(MenuIcon::Pointer.standard_id(), Some(12));
    assert_eq!(MenuIcon::SaveAll.standard_id(), Some(21));
    assert_eq!(MenuIcon::StepOut.standard_id(), Some(26));
    fn raster(icon: MenuIcon<'_>, enabled: bool) -> [[u32; 14]; 14] {
        let mut pixels = [[0; 14]; 14];
        draw(icon, enabled, |x, y, w, h, color| {
            assert!(x + w <= 14 && y + h <= 14);
            for row in &mut pixels[y..y + h] {
                row[x..x + w].fill(color);
            }
        });
        pixels
    }

    for (id, &icon) in MenuIcon::STANDARD.iter().enumerate() {
        assert_eq!(icon.standard_id(), Some(id as u8));
        let dim = raster(icon, false);
        for &other in &MenuIcon::STANDARD[..id] {
            assert!(dim != raster(other, false), "indistinct disabled icon {id}");
        }
        let enabled = raster(icon, true);
        for (a, b) in enabled.iter().flatten().zip(dim.iter().flatten()) {
            assert_eq!(*a == 0, *b == 0);
            if *a != 0 {
                assert_ne!(a, b);
            }
        }
        assert!(dim.iter().flatten().any(|&c| c != 0));
    }
}
