import { File, Paths } from 'expo-file-system';

import type { SavedField } from '../core/saved';
import { Store } from './store';

export interface SavedState {
  loaded: boolean;
  fields: SavedField[];
  error: string | null;
}

/** Saved fields, newest first. Stored as one small JSON file on the phone. */
export const savedStore = new Store<SavedState>({ loaded: false, fields: [], error: null });

function file(): File {
  return new File(Paths.document, 'fields.json');
}

let loading: Promise<void> | null = null;

/** Load once (later calls reuse the first load). */
export function loadSaved(): Promise<void> {
  loading ??= (async () => {
    try {
      const f = file();
      const fields = f.exists ? (JSON.parse(await f.text()) as SavedField[]) : [];
      savedStore.set({ loaded: true, fields: fields.filter((x) => x?.version === 1), error: null });
    } catch (e) {
      savedStore.set({ loaded: true, fields: [], error: e instanceof Error ? e.message : String(e) });
    }
  })();
  return loading;
}

async function persist(fields: SavedField[]): Promise<void> {
  savedStore.set((s) => ({ ...s, fields }));
  try {
    const f = file();
    if (!f.exists) f.create();
    await f.write(JSON.stringify(fields));
  } catch (e) {
    savedStore.set((s) => ({ ...s, error: e instanceof Error ? e.message : String(e) }));
  }
}

/** Insert or replace (by id), keeping newest first. */
export async function upsertSaved(field: SavedField): Promise<void> {
  await loadSaved();
  const rest = savedStore.get().fields.filter((f) => f.id !== field.id);
  await persist([field, ...rest]);
}

export async function renameSaved(id: string, name: string): Promise<void> {
  await loadSaved();
  await persist(savedStore.get().fields.map((f) => (f.id === id ? { ...f, name } : f)));
}

export async function deleteSaved(id: string): Promise<void> {
  await loadSaved();
  await persist(savedStore.get().fields.filter((f) => f.id !== id));
}
