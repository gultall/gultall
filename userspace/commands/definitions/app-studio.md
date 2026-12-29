Launch App Studio from Programs or run `app-studio [PROJECT]` in a graphical
session. A project argument skips the chooser. Otherwise, enter a name and
parent folder on New and choose Create. Browse for a project folder on
Existing or reopen a project from Recent. Ctrl+N and Ctrl+O return to
the chooser. Ctrl+S saves the active tab. Ctrl+Shift+S saves all.

Drag controls from Toolbox onto the form. Double-click a Button to edit its
click handler. Double-click a Project row to open a form or module. With
Project focused, F7 opens code and Shift+F7 opens the form designer.
F12 switches views on a form tab. Ctrl+Tab cycles tabs. Project can add a form or
TypeScript module, or remove selected files on the next save. Entry modules
are yours to edit. Before Run, import each new form directly
or indirectly from the entry module, e.g. `import "./forms/Form2.js";`.
Adding a form does not change which form opens at startup.

F5 saves and builds with rad, then starts the application with your permissions.
Only run projects you trust. Ctrl+W closes a tab and prompts for unsaved changes.
File > Close Project closes the project. Close the App Studio window to quit.
