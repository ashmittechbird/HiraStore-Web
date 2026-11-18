import { create } from 'zustand';

/**
 * Short confirmations shown at the bottom of the screen: "Added to cart",
 * "Removed from cart" and the like. Anything can call notify(); <Toaster />
 * shows them.
 */

export interface NoteAction {
  label: string;
  /** A route to open, e.g. '/cart'. */
  to?: string;
  /** Or something to do, e.g. undo. */
  run?: () => void;
}

export interface Note {
  id: number;
  title: string;
  detail?: string;
  action?: NoteAction;
}

interface NotifyStore {
  notes: Note[];
  dismiss: (id: number) => void;
}

/** How long a note stays up. Long enough to read a product name and tap Undo. */
const SHOW_MS = 3500;

/** One at a time is plenty on a phone; a burst of taps replaces, not stacks. */
const MAX_NOTES = 2;

let nextId = 1;

export const useNotify = create<NotifyStore>(set => ({
  notes: [],
  dismiss: id => set(s => ({ notes: s.notes.filter(n => n.id !== id) })),
}));

export function notify(title: string, detail?: string, action?: NoteAction) {
  const id = nextId++;
  useNotify.setState(s => ({ notes: [...s.notes, { id, title, detail, action }].slice(-MAX_NOTES) }));
  setTimeout(() => useNotify.getState().dismiss(id), SHOW_MS);
}
