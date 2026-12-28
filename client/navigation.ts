import { useSyncExternalStore, type MouseEvent } from 'react';
import { readPath, type Book, type Edition } from '../shared/model.ts';

export function go(href: string, replace = false) {
  if (replace) history.replaceState(history.state, '', href);
  else {
    history.replaceState({ ...history.state, scroll: window.scrollY }, '');
    history.pushState({ from: location.pathname + location.search }, '', href);
  }
  window.dispatchEvent(new Event('videre-route'));
  if (!replace) window.scrollTo(0, 0);
}

export function follow(event: MouseEvent<HTMLAnchorElement>) {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
    return;
  event.preventDefault();
  go(event.currentTarget.href);
}

function subscribe(callback: () => void) {
  function back() {
    callback();
    requestAnimationFrame(() => window.scrollTo(0, history.state?.scroll || 0));
  }
  window.addEventListener('popstate', back);
  window.addEventListener('videre-route', callback);
  return () => {
    window.removeEventListener('popstate', back);
    window.removeEventListener('videre-route', callback);
  };
}
export function useLocation() {
  return new URL(useSyncExternalStore(subscribe, () => location.href));
}
export function resume(book: Book, edition: Edition = book.editions[0]) {
  const p = edition.progress;
  return p?.finished
    ? readPath(book.id, edition.version)
    : readPath(book.id, edition.version, p?.page, p?.part);
}
