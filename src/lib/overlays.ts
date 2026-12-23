// Which overlay owns the keyboard right now. Asked of the DOM, so a dialog doesn't have to be
// registered anywhere to keep the global shortcuts away from the Articles behind it.

/** A modal dialog is open. The slide-over reader has the role too, but it is a reading surface. */
export const dialogOpen = (): boolean =>
  document.querySelector('[role="dialog"]:not(.slide-over), [role="alertdialog"]') !== null;

/** A dropdown or context menu is open: letters are its typeahead, arrows move in it. */
export const menuOpen = (): boolean => document.querySelector('[role="menu"]') !== null;
