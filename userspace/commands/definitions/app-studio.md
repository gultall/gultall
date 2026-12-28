Launch App Studio from Programs or run `app-studio [PROJECT]` in a graphical
session. Enter the path of a new directory and choose New. Choose Open for
an existing graphical project. Save writes edited files to the project.

Drag controls from Toolbox onto the form. Double-click a Button to edit its
click handler. Choose Code for the form module or select a module in Project.
Form restores the design surface and floating tools. Project can add a form or
TypeScript module, or remove selected files on the next save. Entry modules
are yours to edit. Before Run, import each new form directly
or indirectly from the entry module, e.g. `import "./forms/Form2.js";`.
Adding a form does not change which form opens at startup.

F5 saves and builds with rad, then starts the application with your permissions.
Only run projects you trust. Closing an editor keeps pending edits in memory.
Close on the toolbar closes the project. Close the App Studio window to quit.
