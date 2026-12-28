import { createContext, useContext } from 'react';
import type { Book, Library } from '../shared/model.ts';
import type { useShelf } from './data.ts';

export type Layer =
  | { type: 'publish'; book?: Book }
  | { type: 'details'; book: Book }
  | { type: 'rename'; tag: string }
  | { type: 'settings' }
  | { type: 'feed'; tag?: string };

export type Theme = 'paper' | 'sepia' | 'dark';

export type AppContext = ReturnType<typeof useShelf> & {
  library: Library;
  open: (layer: Layer | null) => void;
  notify: (text: string) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
};

export const Context = createContext<AppContext | null>(null);
export function useApp() {
  const app = useContext(Context);
  if (!app) throw new Error('Missing Videre context.');
  return app;
}
