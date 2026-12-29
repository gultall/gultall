# Build a greeting in App Studio

Launch App Studio. On **New**, leave **Blank Application** selected.
Enter the project name, choose an existing parent folder under **Location**
and press **Create**. App Studio creates a new project folder and opens
Form1 with a TypeScript module that already imports `MessageBox`.

1. Drag **TextBox** from the toolbox onto Form1. Drag **Button** below it.
   Hover over a symbol to see its name. You can also click a tool and
   then click a point on the form, or Tab to a tool and press Enter to
   insert a control. Choose **Pointer** to return to selection.
2. Drag each control by its body to move it. Drag the lower-right corner
   to resize it. Properties shows the selected control's name and bounds.
   An empty text box displays its name only on the design surface.
3. Double-click the button. Type this line inside the new click method.

   ```ts
   MessageBox.show(this, this.textBox1.text);
   ```

4. Press **F5** or choose **Run**. Type `Hello, Gultall!` in the new app
   and click its button. Dismiss the message, change the text and repeat.
5. Close the running window. Choose **File → Close Project**, press Ctrl+O
   and double-click the folder under **Recent**. Double-click the button
   to revisit the same method.

Run saves the project first. It invokes `rad build` in a separate process
and launches the resulting executable only after a successful check and build.
For example, replace the line with `this.textBox1.text = 42;` and press F5.
The error names the file and line. The edited source remains available and
the previous executable stays closed. Restore the line and press F5 again.
Editing or changing projects while compiling invalidates the pending launch.

## Editing properties and events

Choose **Props** on a Design tab. Pick an object in the dropdown to
inspect a hidden control, or click a control on the form or tray. Click a
row to select its value in the editor below. Type a value and press Enter,
or pick from a list and click **Set**. The designer updates immediately.
Escape cancels text entry. Hover over a row for the full value and help.

Select the form by clicking its empty background. In **Props**, edit **title**
and press Enter to preview its window caption. Clear the value to restore
the project name. The form's class name, tab and TypeScript files are
unchanged. Titles fit one line and up to 36 UTF-8 bytes.
Use the wheel or arrow keys to browse. **A-Z** and **Group** switch between
alphabetical and grouped lists. Expand the panel by dragging a divider.

For a text editor, place a Memo and a Button. Give the Memo the name
`body`. Set the button's name to `clearButton` and text to Clear. Set the
Memo's anchors to `left, top, right, bottom` and the button's to
`right, bottom`. Drag the form's lower-right handle to check the result.
Double-click the button, type `event.form.body.text = "";` and press F5.
Close the app and press F12 to return to Design. Rename the button again.
You can rename matching handlers or keep their names. Either way Ctrl+Z
undoes the field rename and its paired source changes together.

Select **Events** to inspect the form's closing event or a component's
events. **Bound** hides unbound events and **All** brings them back.
A red exclamation mark flags a missing or incompatible method after
TypeScript checks the current source. Press Enter or double-click a row
to open a binding or create a typed handler. To reuse a method, select a
compatible choice below and click **Set**. Choosing **(Unbound)** removes
the binding and leaves your method intact.

## Appearance

Select the form background, a container or one or more controls. In
**Appearance**, a dot marks a local setting and an up arrow marks an
inherited one. Hover for the origin. An unmarked value uses the system
default. Open **…** or press Enter on the property grid to preview a
font or color. Choose a system color or enter an RGB value such as
`#304560`. The font dialog shows a sample at the chosen pixel size.

**OK** applies the fields you changed in one undo step. **Cancel** or
Escape discards them. **Reset** clears only the property you opened.
You can also clear the inline value and press Enter. Other overrides stay
in place. For example, set a form font, set a panel foreground, then give
one label a local foreground. Clearing that foreground reveals the panel
color while the label continues to follow the form font.

## List items and tab pages

Select **items** in Properties on a ListBox, ComboBox, ListView, DataGrid
or TabControl. Click **…** or press Enter. Select a row, edit its text
and use the column picker for tables. Use **Add** or Insert to append,
**Up** and **Down** or Ctrl+Up and Ctrl+Down to move a row, and **Remove**
or Delete with the list focused to delete it. The dot identifies the
original selection. Duplicate captions and empty entries are allowed.
**OK** commits the whole list. Escape cancels the edit.

Click a tab header to browse pages. Drag the header to move the control.
Ctrl+Left and Ctrl+Right switch pages with the tab control selected.
Double-click the header or press F2 to rename. Right-click or press
Shift+F10 for page commands. Confirm removal of a populated page before
committing. Duplicating a page gives its controls new names and IDs and
keeps their bindings to the existing methods.

The visible page determines where new controls land. Choose a child in
the object list to reveal its containing pages. Use **selectedIndex** to
choose the page that opens at runtime and **page** to move a child between
pages. Browsing leaves the saved startup choice intact.

## Placement and selection

Click a tool and draw a rectangle for custom bounds. Double-click a visual
tool to insert its default size. **grid** sets the snap interval in pixels
for this Studio session. Zero turns snapping off. Hold Shift to bypass it
during a drag. Use arrows to nudge the selection, Shift+arrows to resize,
and Ctrl for a larger step.

Ctrl+click siblings to select a group. Shared properties show **(mixed)**
when values differ. Each edit changes just that property on the group.
Choose **arrange** to line up free-positioned controls against the first
selection, match sizes, or distribute three or more. For a single control,
change **parent** to move it to another container's top left and **tabIndex**
to change the keyboard order among siblings, starting at zero. These edits
use the same undo history as your form's source.

## Toolbox and component tray

Click a category header to collapse or expand it. Use the wheel, the
bottom arrow buttons or Page Up and Page Down to scroll. Tab into the
toolbox, use the arrow keys to browse and press Enter to insert.

Drop a control on a container to use coordinates relative to its content
area. A GroupBox leaves space for its caption. FlowPanel positions its
children automatically. GridPanel and Splitter manage both position and
size. Splitter holds two children. Drop on a TabControl to use its selected
page. Use the wheel over the form to scroll vertically and Shift+wheel to
scroll horizontally.

Click a nonvisual tool or drag it onto the design surface to add it to the
tray. The tray holds timers, dialogs, clipboard components and image lists.
Click an item to inspect it, use Left and Right to change selection and
Ctrl+Left or Ctrl+Right to reorder. While the design surface has focus,
Page Up and Page Down cycle components. Delete removes the selection, its
children and their bindings. Handler code remains in your module. Ctrl+Z
restores the removed components.

Double-click an item or press Enter on a selection to open its first
event, if available. The designer calls stock visual painters
and shows placeholders for blank images and canvases. It never starts
project timers, opens project dialogs or evaluates project modules.
Use the conventional exported default class extending the generated form
base for automatic handler insertion. A binding stores the component ID
and method name. An unresolved binding opens the source for repair.

The [toolkit gallery](studio-gallery.md) shows available controls. APIs
such as MessageBox, Preferences and Application timers are called from
code. They have no instance to place on a form.

## Ticking timers

Add a Label to the form and a Timer to the tray. Leave **enabled** set
to **true** and **interval** at 1000 milliseconds. Double-click the Timer
and enter these lines inside the generated Tick handler.

```ts
this.label1.text = new Date().toLocaleTimeString();
this.label1.invalidate();
```

Press F5. The clock starts when the form opens. Updating the text and
invalidating the label repaints it even when there is no user input.
Set **enabled** to **false** to defer ticking until you assign
`this.timer1.enabled = true` in a handler. Older forms without an explicit
setting also default to enabled when rebuilt. If your code previously
started a timer later, disable it in Properties to retain the delay.

## Focused host check

After a normal image build, set `SDK` to its corresponding directory under
`build/developer-tools/`. Run from the repository root.

```sh
"$SDK"/bootstrap/quickjs-*/qjs tests/applications/fixtures/navigation.mjs "$PWD/$SDK/stage/usr/share/gultall"
"$SDK"/bootstrap/quickjs-*/qjs tests/applications/fixtures/designer.mjs "$PWD/$SDK/stage/usr/share"
"$SDK"/bootstrap/quickjs-*/qjs tests/applications/fixtures/inspector.mjs "$PWD/$SDK/stage/usr/share"
"$SDK"/bootstrap/quickjs-*/qjs tests/applications/fixtures/toolbox.mjs "$PWD/$SDK/stage/usr/share"
```

These checks cover chooser and Project keyboard and pointer input, recent
project preferences, stock rendering, drag cancellation, geometry, handler navigation,
TypeScript compilation, packaging, failed builds and stale completion handling.
The fixture simulates native input and process results. Use the steps above
in a running guest to verify native input, persistence and launching.
