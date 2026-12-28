#![cfg_attr(not(test), no_std)]
#![cfg_attr(test, allow(dead_code))]

#[path = "../../libraries/clipboard_client.rs"]
mod clipboard_client;
#[path = "../../libraries/clipboard_wire.rs"]
mod clipboard_wire;
#[path = "../../libraries/buffer.rs"]
#[allow(dead_code)]
mod storage;
use storage as buffer;
#[path = "../../libraries/desktop.rs"]
mod desktop;
#[path = "../../libraries/desktop_client.rs"]
mod desktop_client;
#[path = "../../libraries/desktop_geometry.rs"]
mod desktop_geometry;
#[path = "../../libraries/ui_dialogs.rs"]
mod ui_dialogs;
use ui_dialogs::{dialog_paint, textbox};
mod input_applet;
#[allow(dead_code)]
#[path = "../../libraries/path_field.rs"]
mod path_field;
#[path = "../../libraries/ui/text_field.rs"]
mod text_field;

#[path = "../../libraries/ui_font.rs"]
#[allow(dead_code)]
mod ui_font;

input_applet::applet!(true);
