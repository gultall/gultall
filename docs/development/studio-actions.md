# Shared UI actions

An `Action` represents one command. Share the same instance across controls,
then install one shortcut dispatcher on the form. For example, use the
following setup inside a function with a `saveDocument()` callback.

```ts
import {Action, Form, MenuBar, PopupMenu, SystemIcons, ToolBar} from "gultall/ui";

export function documentWindow(saveDocument: () => void) {
    const save = new Action({
        text: "Save", icon: SystemIcons.save, execute: saveDocument,
        shortcut: {ctrl: true, code: 31, label: "Ctrl+S"},
    });
    const menu = new MenuBar(1, 0, 0, 400, 24, [{text: "File", items: [save]}]);
    const tools = new ToolBar(2, 0, 24, 400, 33, [save]);
    const popup = new PopupMenu(3, [save]);
    tools.contextMenu = popup;
    const form = new Form("Document", 400, 300, [menu, tools, popup]);
    form.nativeMenu = false;
    form.onKeyDown = event => menu.shortcuts(form, event);
    form.show();
    return save;
}
```

Setting `save.enabled = false` redraws the bound controls and blocks the
shortcut. Use `update` to change multiple properties together. Supply a
synchronous `available` predicate for commands that depend on the current
document. The predicate runs when drawing and before execution. The form
must repaint when the underlying state changes.

F10 opens the menu. Use the arrow keys to navigate, Enter to choose and
Escape to dismiss. Right-click a control with a context menu or use Shift+F10
when that control has focus. Toolbars preserve text focus. Hovering shows
the action hint and shortcut. Use `editingActions(form)` for Cut, Copy,
Paste and Select All on the focused text control.

`Graphics.icon(x, y, SystemIcons.save, enabled)` uses the same artwork as
native menus. Native clients use `PUI_DRAW_ICON` with the corresponding
`PUI_ICON_*` constant in the width field, enabled (1 or 0) in the height
field and empty data. The original IDs 0 through 11 remain unchanged.

Run `qjs tests/applications/fixtures/actions.mjs /absolute/path/to/gultall`
with the bootstrapped toolkit directory to check all four Save gestures,
state propagation, tooltips, disabled icon requests and clipboard routing.
