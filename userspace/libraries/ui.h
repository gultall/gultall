#ifndef GULTALL_UI_H
#define GULTALL_UI_H

#include <stddef.h>
#include <stdint.h>

/* The desktop launches UI clients directly. Merge identical version bytes
 * from multiple translation units and retain the marker under section GC.
 * Console clients using optional dialogs can opt out before including ui.h. */
#if defined(__ELF__) && !defined(GULTALL_CONSOLE_APP)
__asm__(".pushsection .gultall.gui,\"MR\",@progbits,1\n.byte 1\n.popsection");
#endif

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Native x86-64 dialog ABI, SONAME libgultall_ui.so.1.
 * Handles are opaque, owned by the caller, and affine to the creating thread.
 * All callbacks run synchronously on that thread and must not reenter the
 * same dialog. Counts describe bytes or array elements, without terminators.
 * Errors are negative native errno values.
 */

typedef struct gultall_ui_dialog_v1 gultall_ui_dialog_v1;
typedef struct gultall_ui_selection_v1_handle gultall_ui_selection_v1_handle;

typedef struct {
    const uint8_t *data;
    size_t len;
} gultall_ui_span_v1;

/* Query normal placement or restore before first publication (restore=1).
 * xywh contains outer origin and client dimensions in pixels. */
int64_t gultall_ui_v2_placement(uint64_t handle, uint32_t restore, uint32_t xywh[4]);

/* Thread-independent layered app settings. Pass a NULL json span for load
 * (returns byte count in output), otherwise a JSON object for save (zero).
 * Append #key to the filename to patch one geometry member instead.
 * Empty non-NULL json resets only a development file. */
int64_t gultall_ui_v2_preferences(gultall_ui_span_v1 home, gultall_ui_span_v1 name,
                                  gultall_ui_span_v1 json, uint8_t *output, size_t capacity);

/* NULL input reads UTF-8 into capacity writable bytes and returns its byte count.
 * Non-NULL input publishes a readable UTF-8 span. Requires an open v2 window. */
int64_t gultall_ui_v2_clipboard(gultall_ui_span_v1 input, uint8_t *output, size_t capacity);

typedef struct {
    const gultall_ui_span_v1 *data;
    size_t len;
} gultall_ui_spans_v1;

typedef struct {
    gultall_ui_span_v1 label;
    gultall_ui_spans_v1 extensions;
} gultall_ui_filter_v1;

typedef struct {
    const gultall_ui_filter_v1 *data;
    size_t len;
} gultall_ui_filters_v1;

typedef struct {
    void *context;
    int64_t (*step)(void *);
} gultall_ui_progress_v1;

enum {
    GULTALL_UI_OPEN = 0,
    GULTALL_UI_SAVE = 1,
    GULTALL_UI_DIRECTORY = 2,
    GULTALL_UI_FOLDER_FILES = 3,
};

enum {
    GULTALL_UI_INFORMATION = 0,
    GULTALL_UI_WARNING = 1,
    GULTALL_UI_ERROR = 2,
    GULTALL_UI_QUESTION = 3,
};

enum {
    GULTALL_UI_BUTTON_OK = 0,
    GULTALL_UI_BUTTON_OK_CANCEL = 1,
    GULTALL_UI_BUTTON_YES_NO = 2,
    GULTALL_UI_BUTTON_DISCARD_CANCEL = 3,
    GULTALL_UI_BUTTON_SAVE_DISCARD_CANCEL = 4,
    /* Prepend the borrowed UTF-8 button caption to lines, before the
     * zero to eight body lines. The result is CHOICE_CUSTOM or CANCEL. */
    GULTALL_UI_BUTTON_CUSTOM_CANCEL = 6,
};

enum {
    GULTALL_UI_CHOICE_OK = 0,
    GULTALL_UI_CHOICE_CANCEL = 1,
    GULTALL_UI_CHOICE_YES = 2,
    GULTALL_UI_CHOICE_NO = 3,
    GULTALL_UI_CHOICE_DISCARD = 4,
    GULTALL_UI_CHOICE_SAVE = 5,
    GULTALL_UI_CHOICE_CUSTOM = 6,
};

enum {
    GULTALL_UI_STAY = 0,
    GULTALL_UI_DISMISS = 1,
    GULTALL_UI_SELECT = 2,
};

enum {
    GULTALL_UI_TEXT_SELECTION = 0,
    GULTALL_UI_REPLACEMENT_PATH = 1,
};

enum {
    GULTALL_UI_TEXT_REPLACE = 0,
    GULTALL_UI_SELECT_ALL = 1,
    GULTALL_UI_REJECT_REPLACEMENT = 2,
    GULTALL_UI_SET_HINT = 3,
};

typedef struct {
    size_t size;
    uint64_t kind;
    gultall_ui_span_v1 title, home, initial, name, save_label, save_extension;
    gultall_ui_filters_v1 filters;
} gultall_ui_picker_config_v1;

typedef struct {
    size_t size;
    gultall_ui_span_v1 title;
    gultall_ui_spans_v1 lines;
    uint32_t icon, buttons, default_choice, reserved;
} gultall_ui_message_config_v1;

typedef struct {
    gultall_ui_span_v1 title, icon;
    size_t width, height;
} gultall_ui_info_v1;

typedef struct {
    gultall_ui_span_v1 bytes;
    size_t cursor;
} gultall_ui_text_v1;

typedef struct {
    size_t width, height;
    uint64_t op, a, b;
} gultall_ui_event_v1;

typedef struct {
    uint32_t *pixels;
    size_t len, width, height;
} gultall_ui_frame_v1;

typedef struct {
    int32_t ascender, descender, height, max_advance;
    uint32_t monospace;
} gultall_ui_metrics_v1;

typedef struct {
    int32_t left, top, advance;
    uint32_t width, height, pitch, missing;
    const uint8_t *coverage;
} gultall_ui_raster_v1;

typedef struct {
    void *context;
    int32_t (*metrics)(void *, uint32_t px, gultall_ui_metrics_v1 *);
    int32_t (*advance)(void *, uint32_t px, uint32_t scalar, int32_t *);
    int32_t (*glyph)(void *, uint32_t px, uint32_t scalar, gultall_ui_raster_v1 *);
    uint32_t (*covers)(void *, uint32_t scalar);
} gultall_ui_font_v1;

/*
 * Set config.size to sizeof(*config), reserved to zero. Title and message
 * lines are UTF-8. A picker may retain title, home, save_label,
 * save_extension, and filters including nested extension spans until
 * destruction. A message may retain the title and individual line bytes.
 * NULL/0 home and initial mean absent. Create writes NULL on failure.
 * Pass a live progress table. A NULL step disables the heartbeat callback.
 */
int64_t gultall_ui_v1_picker_create(const gultall_ui_picker_config_v1 *,
    const gultall_ui_progress_v1 *, gultall_ui_dialog_v1 **);
int64_t gultall_ui_v1_message_create(const gultall_ui_message_config_v1 *,
    gultall_ui_dialog_v1 **);
void gultall_ui_v1_destroy(gultall_ui_dialog_v1 *);
int64_t gultall_ui_v1_info(gultall_ui_dialog_v1 *, gultall_ui_info_v1 *);

/*
 * Draw into width*height writable XRGB8888 pixels. Font metrics and advances
 * use signed 26.6 pixels, glyph pitch and coverage use bytes. A successful
 * glyph callback lends a pitch*height coverage mask until the next font
 * callback. Callback pointers and their context are live through draw.
 */
int64_t gultall_ui_v1_draw(gultall_ui_dialog_v1 *, const gultall_ui_frame_v1 *,
    const gultall_ui_font_v1 *);
/* Events use the native window protocol; a selected message returns SELECT + choice. */
int64_t gultall_ui_v1_event(gultall_ui_dialog_v1 *, const gultall_ui_event_v1 *);
/* Consume a pending picker SELECT; out is NULL when no selection is ready. */
int64_t gultall_ui_v1_activate(gultall_ui_dialog_v1 *,
    const gultall_ui_progress_v1 *, gultall_ui_selection_v1_handle **);
int64_t gultall_ui_v1_selection(gultall_ui_selection_v1_handle *,
    gultall_ui_span_v1 *path, uint32_t *overwrite);
void gultall_ui_v1_selection_destroy(gultall_ui_selection_v1_handle *);

/* Picker-only methods. Tick, text and focus return 0 or 1 on success. */
int64_t gultall_ui_v1_tick(gultall_ui_dialog_v1 *, uint64_t now,
    const gultall_ui_progress_v1 *);
void gultall_ui_v1_error(gultall_ui_dialog_v1 *, int64_t error);
/* Text is borrowed until the next mutating dialog operation. */
int64_t gultall_ui_v1_text(gultall_ui_dialog_v1 *, uint32_t property,
    gultall_ui_text_v1 *);
/* SET_HINT borrows UTF-8 bytes while they are the current hint. */
int64_t gultall_ui_v1_edit(gultall_ui_dialog_v1 *, uint32_t action,
    gultall_ui_span_v1 bytes);
int64_t gultall_ui_v1_focus(gultall_ui_dialog_v1 *, size_t width, size_t height,
    uint64_t point);

/* Hosted forms. Controls are in tab order, coordinates exclude the menu bar.
 * Keep all descriptors and strings live until run returns. During a callback
 * only label/button captions may be replaced. The text event borrows UTF-8
 * bytes for this call only. Return zero to continue, positive to close or a
 * negative native error. Do not reenter run. One active form per process. */
enum { PUI_LABEL, PUI_BUTTON, PUI_TEXT, PUI_CHECK, PUI_RADIO, PUI_SLIDER,
       PUI_LIST, PUI_COMBO, PUI_TABS };
/* List, combo and tab captions contain newline-separated choices. Value
 * is the zero-based selection. Tabs are 24 pixels high. Use Up/Down or
 * Left/Right to change the selection. Sliders have a range of 0..100. */
enum { PUI_STRETCH_X=1, PUI_STRETCH_Y=2, PUI_RIGHT=4, PUI_BOTTOM=8 };
typedef struct {
    uint32_t kind, flags, x, y, width, height, value, group;
    gultall_ui_span_v1 caption;
} gultall_ui_control_v1;
typedef int64_t (*gultall_ui_form_event_v1)(void *, size_t index, uint32_t value,
                                          gultall_ui_span_v1 text);
int64_t gultall_ui_v1_run(gultall_ui_span_v1 title, uint32_t width, uint32_t height,
    const gultall_ui_control_v1 *controls, size_t count,
    gultall_ui_form_event_v1 event, void *context);

/* Canvas controls require a v2 descriptor with a canvas callback. Coordinates
 * are in control-local pixels. Keys and buttons use native input codes.
 * Return zero or a negative errno. The event is borrowed for this call only.
 * Capture is automatic during a drag and ends on release or cancellation. */
enum { PUI_CANVAS = 9 };
/* Opt in to Tab, translated printable key bytes in x (zero if absent)
 * and wheel events with signed vertical steps in code. */
enum { PUI_COMPOSITE = 16 };
enum { PUI_PAINT, PUI_POINTER_DOWN, PUI_POINTER_UP, PUI_POINTER_MOVE,
       PUI_POINTER_CANCEL, PUI_KEY_DOWN, PUI_KEY_UP, PUI_WHEEL };
typedef struct {
    uint32_t type, width, height, focused, code, shift, ctrl, repeat;
    int32_t x, y;
    uint64_t paint;
} gultall_ui_canvas_event_v2;
typedef int64_t (*gultall_ui_canvas_v2)(void *, uint64_t window, uint64_t id,
                                      const gultall_ui_canvas_event_v2 *);

/* Only valid synchronously during PUI_PAINT on the UI thread. A retired
 * paint returns -116. The clip intersects the control and surface bounds.
 * RGB is 0xRRGGBB. Image data is tightly packed RGBA8. Text uses UTF-8,
 * a baseline origin and 15px UI font. Measure returns advance in pixels.
 * Line uses width,height as signed endpoint coordinates. */
enum { PUI_FILL, PUI_LINE, PUI_IMAGE, PUI_DRAW_TEXT, PUI_MEASURE,
       /* Sized variants take a pixel font size (8..64) in width. */
       PUI_SIZED_TEXT, PUI_SIZED_MEASURE,
       /* 14x14 system icon at x,y. width = PUI_ICON_* ID, height = enabled (0 or 1). */
       PUI_DRAW_ICON,
       /* Fixed cells, width = size in px (8..64), height = 0. One cell
        * per UTF-8 scalar. CELL_WIDTH takes no data and returns pixels. */
       PUI_CELL_TEXT, PUI_CELL_WIDTH,
       /* UTF-8 label, full button rectangle. rgb = button state bits
        * plus optional pixel font size (8..64) shifted left 8. */
       PUI_DRAW_BUTTON };
enum { PUI_BUTTON_PRIMARY=1, PUI_BUTTON_FOCUSED=2,
       PUI_BUTTON_PRESSED=4, PUI_BUTTON_DISABLED=8 };
typedef struct {
    uint32_t op, rgb;
    int32_t x, y, width, height;
    int32_t clip_x, clip_y, clip_width, clip_height;
    gultall_ui_span_v1 data;
} gultall_ui_draw_v2;
int64_t gultall_ui_v2_draw(uint64_t paint, const gultall_ui_draw_v2 *command);
int64_t gultall_ui_v2_focus(uint64_t window, uint64_t id);
int64_t gultall_ui_v2_capture_pointer(uint64_t window, uint64_t id, uint32_t enabled);

/* Independently pumped forms. Use one UI thread for the entire process.
 * A v2 session starts with the first successful open and ends after the
 * last disposal. Do not overlap it with v1_run, v1_run_menus or v1_crash.
 * Calls from callbacks fail with -16. Queue other UI operations until pump
 * returns. The event callback follows the v1 return and text conventions.
 *
 * Set size to sizeof(*config), reserved to zero. Each control has a unique
 * nonzero caller-assigned ID in the parallel ids array. Keep the arrays,
 * title and referenced data live and unchanged until disposal, except for
 * label/button captions as in v1. The config itself is read only during open.
 * group=0 starts an independent group. Supply any live document handle in
 * that group to add another modeless document or PUI_TOOL floating window.
 * Closing the first document leaves its siblings live. Dispose tools when
 * done with them, including those hidden after their last document closes.
 */
/* PUI_MODAL uses group as a mapped owner. Close children before their
 * owner. PUI_DEFER_CLOSE delivers title-bar/menu close (also Escape in a
 * modal window) to event with control_id=0 and value=CHOICE_CANCEL.
 * Return zero and decide after pump, including to veto closure. */
/* PUI_NO_MENU lets the client provide its own commands. Its controls use
 * the entire client rectangle, including the usual 24-pixel menu area. */
enum { PUI_TOOL = 1, PUI_MODAL = 2, PUI_DEFER_CLOSE = 4, PUI_NO_MENU = 8 };
typedef int64_t (*gultall_ui_form_event_v2)(void *context, uint64_t window,
    uint64_t control_id, uint32_t value, gultall_ui_span_v1 text);
typedef struct {
    size_t size;
    gultall_ui_span_v1 title;
    uint32_t width, height;
    const gultall_ui_control_v1 *controls;
    const uint64_t *ids;
    size_t count;
    uint64_t group;
    uint32_t flags, reserved;
    gultall_ui_form_event_v2 event;
    void *context;
    gultall_ui_canvas_v2 canvas;
} gultall_ui_form_v2;

/* Open returns 0 and a process-unique handle, or negative errno and zero.
 * Pump regularly (at least once a second) while forms exist. It does not
 * wait for input. A pass handles up to eight queued events per window plus
 * events received during synchronous desktop requests. Returns 1 for work,
 * 0 if idle or a negative error. A nonzero *closed identifies the single
 * disposed window, including callback errors. Zero means none retired.
 * close synchronously discards pending input. invalidate schedules a paint.
 * Both return 0 on success. Unknown or retired handles return -116, as
 * does pump with no session. Outputs must be writable and unaliased. */
int64_t gultall_ui_v2_open(const gultall_ui_form_v2 *config, uint64_t *window);
/* Run the owned system Open dialog. Inputs are borrowed for this call.
 * Returns path bytes copied without a terminator, zero on cancel, or -errno. */
int64_t gultall_ui_v2_open_file(uint64_t owner, gultall_ui_span_v1 title,
    gultall_ui_span_v1 home, gultall_ui_span_v1 initial, uint8_t *output, size_t capacity);

/* Owned stock message. Retain strings until close. event receives ID
 * zero and a CHOICE value. Dismissal always reports CHOICE_CANCEL. */
int64_t gultall_ui_v2_message(uint64_t owner, const gultall_ui_message_config_v1 *,
    gultall_ui_form_event_v2 event, void *context, uint64_t *window);
/* Refresh dirty windows. Synchronous presentation may enqueue input into
 * the client's native callbacks. Defer script dispatch until pump returns. */
int64_t gultall_ui_v2_update_display(void);
int64_t gultall_ui_v2_pump(uint64_t *closed);
int64_t gultall_ui_v2_close(uint64_t window);
int64_t gultall_ui_v2_invalidate(uint64_t window);

/* Standalone error dialog. Close returns zero. More details calls the
 * provider once on the UI thread. Retain the returned UTF-8 text and name
 * until return. Do not reenter a hosted form or dialog in the callback. */
int64_t gultall_ui_v1_crash(gultall_ui_span_v1 name,
    gultall_ui_span_v1 (*details)(void *), void *context);

/* Optional menus for hosted forms. Retain all arrays and UTF-8 strings
 * unchanged until run_menus returns. NULL config is identical to run.
 * The first root uses the window title and Alt+A. Its items go between
 * About and Exit. Set config.flags to PUI_NO_ABOUT to omit About.
 * Put all roots first. Each additional root uses a unique lowercase ASCII
 * mnemonic. A submenu points to an earlier menu and its zero-based item
 * (before automatic entries). Use a unique parent row for each submenu.
 * Use up to 64 menus, 1024 items total, 256 bytes per label, 64 per shortcut.
 * Zero reserved fields. Set config.size to sizeof(config).
 *
 * A nonzero key binds Ctrl + native keyboard scan code. Supply its display
 * string in shortcut. PUI_MENU_ALT replaces Ctrl and PUI_MENU_SHIFT adds
 * Shift. Use zero key and an empty shortcut for unbound items and parents.
 * PUI_MENU_CHECK toggles independently. A nonzero group defines mutually
 * exclusive radio items across the form. At most one starts selected.
 * Parents have neither checks nor radio groups. The command callback
 * receives the updated selection bit and follows the form callback's
 * return convention. Disabled commands never dispatch. */
#define PUI_MENU_ROOT UINT32_MAX
enum { PUI_NO_ABOUT = 1 };
enum { PUI_MENU_CHECK=1, PUI_MENU_SELECTED=2, PUI_MENU_DISABLED=4,
       PUI_MENU_ALT=8, PUI_MENU_SHIFT=16 };
typedef struct {
    gultall_ui_span_v1 label, shortcut;
    uint32_t command, flags, group, key;
} gultall_ui_menu_item_v1;
typedef struct {
    gultall_ui_span_v1 label;
    const gultall_ui_menu_item_v1 *items;
    size_t count;
    uint32_t mnemonic, parent, row, reserved;
} gultall_ui_menu_v1;
/* Optional artwork uses packed, row-major RGBA8. For a custom menu
 * icon pass 14x14 pixels (alpha >= 128 draws). Stock icons take no pixels.
 * Checks and radio marks occupy the same slot and take precedence. */
enum {
    PUI_ICON_GENERIC, PUI_ICON_CUT, PUI_ICON_COPY, PUI_ICON_PASTE,
    PUI_ICON_FOLDER, PUI_ICON_NEW, PUI_ICON_SAVE, PUI_ICON_TRASH,
    PUI_ICON_EXIT, PUI_ICON_INFORMATION, PUI_ICON_SETTINGS, PUI_ICON_UNDO,
    PUI_ICON_POINTER, PUI_ICON_TEXT_BOX, PUI_ICON_BUTTON, PUI_ICON_FORM,
    PUI_ICON_MODULE, PUI_ICON_VIEW_CODE, PUI_ICON_VIEW_DESIGNER, PUI_ICON_RUN,
    PUI_ICON_REDO, PUI_ICON_SAVE_ALL,
    PUI_ICON_STOP, PUI_ICON_PAUSE, PUI_ICON_STEP_OVER, PUI_ICON_STEP_INTO, PUI_ICON_STEP_OUT,
    PUI_ICON_CUSTOM = 256
};
typedef struct {
    uint32_t kind, reserved;
    gultall_ui_span_v1 pixels;
} gultall_ui_menu_icon_v1;
typedef struct {
    size_t size;
    const gultall_ui_menu_v1 *menus;
    size_t count;
    int64_t (*command)(void *context, uint32_t id, uint32_t selected);
    uint32_t flags, reserved;
    /* Optional About description and 32x32 RGBA8 icon. Leave empty for
     * defaults. Retain all spans and arrays unchanged until return. */
    gultall_ui_span_v1 description, about_icon;
    /* Zero entries or one per supplied item, in menu order, excluding
     * automatic About and Exit entries. */
    const gultall_ui_menu_icon_v1 *icons;
    size_t icon_count;
} gultall_ui_menus_v1;
int64_t gultall_ui_v1_run_menus(gultall_ui_span_v1 title, uint32_t width, uint32_t height,
    const gultall_ui_control_v1 *controls, size_t count,
    gultall_ui_form_event_v1 event, void *context, const gultall_ui_menus_v1 *config);

#ifdef __cplusplus
}
#endif
#endif
