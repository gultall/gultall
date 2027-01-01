Launch App Studio from Programs or run `app-studio [PROJECT]` in a graphical
session. Double-click a .studio file in File Manager to open its project.
A project folder or manifest argument skips the chooser. Otherwise, enter a name and
parent folder on New and choose Create. Use Open or Ctrl+O to select a .studio file or legacy project.json.
Ctrl+N opens New, where Recent also lists previous projects. Ctrl+S saves the active tab. Ctrl+Shift+S saves all.

Drag tools onto the form or into a container. Use the wheel to scroll
the Toolbox and click a heading to collapse a category. Timers, dialogs,
image lists and clipboard components appear in the tray below the form.
Delete removes the selected component. Double-click a Button to edit its
click handler. Double-click a Project row to open a form or module. With
Project focused, F7 opens code and Shift+F7 opens the form designer.
F12 switches views on a form tab. Ctrl+Tab cycles tabs. Project can add a form or
TypeScript module, or remove selected files on the next save. Entry modules
are yours to edit. Before Run, import each new form directly
or indirectly from the entry module, e.g. `import "./forms/Form2.js";`.
Adding a form does not change which form opens at startup.

In Design, select a Properties row, edit the value below and press Enter
or click Set. Hover for help. A-Z and Group change the order. Ctrl+click
siblings to edit common properties or arrange them. Grid sets snapping
in pixels. Hold Shift while dragging to bypass it. Change parent to move
into a container and tabIndex to order siblings. Arrow keys nudge the
selection and Shift+arrows resize it.

Events lists bindings for the selection. Bound shows only connected
events. Double-click a row or press Enter to open or create a handler.
Select an existing method below and click Set to reuse it. Choosing
(Unbound) leaves your method in the module. Ctrl+Z undoes the edit.

Use View to toggle the Toolbox, Project, Properties and Output panes.
Click − to collapse or + to restore. Tab to a header and press Enter
or Space for the same action. Drag dividers to resize panes.

F5 saves and builds with rad, then starts the application with your permissions.
Click a line number or press F9 to toggle a breakpoint. A breakpoint on a
handler declaration stops on entry. The Run button becomes Stop. Use
the toolbar to pause, continue or step. While paused, use F10
to step over, F11 to step into, Shift+F11 to step out or F5 to continue.
Ctrl+G opens Immediate while paused. Enter evaluates JavaScript in the
stopped scope with the application's permissions. The editor highlights the
running line. If you edit the file, an amber pane shows the running copy. Edits marked Next run take effect after restarting.
Ctrl+Break requests a pause. Shift+F5 stops. Ctrl+F5 runs without debugging.
Only run projects you trust. Ctrl+W closes a tab and prompts for unsaved changes.
File > Close Project closes the project. Close the App Studio window to quit.

In Code, press Ctrl+F7 to check unsaved files. Check and F5 report compiler
errors in Output. Click a diagnostic or use the arrow keys and Enter to jump
to its source span. Hover over the red underline to read the message.
Use F8 and Shift+F8 to navigate diagnostics, or Ctrl+F8 for the selected
message. Edit the source, then run Check again to refresh diagnostics.
