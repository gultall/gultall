use crate::{buffer::Buffer, image::Image};

pub(super) enum Hardware {
    Screen,
    Memory,
    Cpu,
    Disk,
    Folder,
}

const ART: [(&str, &[u8]); 16] = [
    ("", include_bytes!("../../../assets/icons/generic.png")),
    (
        "init",
        include_bytes!("../../../assets/icons/appearance.png"),
    ),
    ("editor", include_bytes!("../../../assets/icons/editor.png")),
    (
        "terminal",
        include_bytes!("../../../assets/icons/terminal.png"),
    ),
    (
        "resource-monitor",
        include_bytes!("../../../assets/icons/resource-monitor.png"),
    ),
    (
        "image-viewer",
        include_bytes!("../../../assets/icons/image-viewer.png"),
    ),
    (
        "pdf-viewer",
        include_bytes!("../../../assets/icons/pdf-viewer.png"),
    ),
    ("scopa", include_bytes!("../../../assets/icons/scopa.png")),
    (
        "calculator",
        include_bytes!("../../../assets/icons/calculator.png"),
    ),
    (
        "stickers",
        include_bytes!("../../../assets/icons/stickers.png"),
    ),
    ("paint", include_bytes!("../../../assets/icons/paint.png")),
    (
        "pine-pairs",
        include_bytes!("../../../assets/icons/pine-pairs.png"),
    ),
    (
        "summit-stacks",
        include_bytes!("../../../assets/icons/summit-stacks.png"),
    ),
    (
        "font-viewer",
        include_bytes!("../../../assets/icons/font-viewer.png"),
    ),
    (
        "json-editor",
        include_bytes!("../../../assets/icons/json-editor.png"),
    ),
    (
        "hex-editor",
        include_bytes!("../../../assets/icons/hex-editor.png"),
    ),
];

pub(super) const SIDE: usize = 18;
pub(super) type Icon = [u32; SIDE * SIDE];
pub(super) struct Icons(Buffer<Option<Icon>>);

impl Icons {
    pub(super) fn load() -> Self {
        let mut icons = Buffer::new();
        if icons.reserve(ART.len()).is_ok() {
            for (_, bytes) in ART {
                let icon = Image::first_frame(bytes).ok().and_then(|image| {
                    let (width, height) = image.size();
                    (width != 0 && height != 0).then(|| {
                        core::array::from_fn(|i| {
                            image.pixels()
                                [(i / SIDE * height / SIDE) * width + i % SIDE * width / SIDE]
                        })
                    })
                });
                icons.push(icon);
            }
        }
        Self(icons)
    }

    pub(super) fn process(&self, name: &str) -> Option<&Icon> {
        let index = ART
            .iter()
            .position(|(known, _)| *known == name)
            .unwrap_or(0);
        self.0.get(index)?.as_ref().or(self.0[0].as_ref())
    }
}
