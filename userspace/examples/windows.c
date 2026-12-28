#include <gultall/ui.h>
#include <stdio.h>
#include <time.h>

#define TEXT(s) {(const uint8_t *)(s), sizeof(s) - 1}
enum { FIELD = 42, CLOSE = 17 };
static const uint64_t ids[] = {FIELD, CLOSE};
static const gultall_ui_control_v1 controls[] = {
    {PUI_TEXT, PUI_STRETCH_X, 12, 12, 184, 28, 0, 0, TEXT("")},
    {PUI_BUTTON, PUI_RIGHT, 112, 48, 84, 28, 0, 0, TEXT("Close")}
};
static uint64_t windows[4];

static int64_t changed(void *context, uint64_t window, uint64_t id,
                       uint32_t value, gultall_ui_span_v1 text) {
    (void)value;
    uint64_t *slot = context;
    if (*slot != window) return -116;
    if (id == CLOSE) return 1;
    if (id != FIELD) return -22;
    printf("%ld %.*s\n", (long)(slot - windows), (int)text.len, (const char *)text.data);
    return 0;
}

int main(void) {
    const gultall_ui_span_v1 titles[] = {
        TEXT("Document A"), TEXT("Document B"), TEXT("Find"), TEXT("Toolbox")
    };
    int result = 1;
    for (int i = 0; i < 4; ++i) {
        gultall_ui_form_v2 form = {
            .size = sizeof form, .title = titles[i], .width = 208, .height = 112,
            .controls = controls, .ids = ids, .count = 2,
            .group = windows[0], .flags = i == 3 ? PUI_TOOL : 0,
            .event = changed, .context = &windows[i]
        };
        if (gultall_ui_v2_open(&form, &windows[i]) < 0) goto done;
    }

    while (windows[0] || windows[1] || windows[2]) {
        uint64_t closed;
        int64_t rc = gultall_ui_v2_pump(&closed);
        if (closed) {
            for (int i = 0; i < 4; ++i)
                if (windows[i] == closed) windows[i] = 0;
            // Late work from this instance cannot target another document.
            if (gultall_ui_v2_invalidate(closed) != -116) goto done;
        }
        if (rc < 0) goto done;
        if (!rc) nanosleep(&(struct timespec){.tv_nsec = 10000000}, NULL);
    }
    result = 0;
done:
    for (int i = 0; i < 4; ++i)
        if (windows[i] && gultall_ui_v2_close(windows[i]) != 0) result = 1;
    return result;
}
