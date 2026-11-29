import { useSyncExternalStore } from 'react';

/** Minimal observable store for module-level state shared across screens. */
export class Store<T> {
  private listeners = new Set<() => void>();
  constructor(private state: T) {}

  get = (): T => this.state;

  set = (next: T | ((prev: T) => T)): void => {
    this.state = typeof next === 'function' ? (next as (p: T) => T)(this.state) : next;
    for (const l of this.listeners) l();
  };

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
