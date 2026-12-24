import { createContext, useContext, useRef, useState } from 'react';
import type {
  StructuralChange,
  StructuralPreview
} from '@hyllahq/api-types/structuralChangesContract';
import { usePreviewThumbnails } from '../assets/usePreviewThumbnails';
import { api } from '../lib/apiClient';

type Draft = {
  changes: StructuralChange[];
  preview: StructuralPreview | null;
};

export const useStructuralDraft = (workspace: string, entityId: string) => {
  const [draft, setDraft] = useState<Draft>({ changes: [], preview: null });
  const held = useRef(draft);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const [busy, setBusy] = useState(0);
  const replace = (changes: StructuralChange[]) => {
    held.current = { changes, preview: null };
    setDraft(held.current);
  };
  const refresh = (changes: StructuralChange[]) => {
    setBusy(count => count + 1);
    const work = queue.current.then(async () => {
      const preview = await api.changeRequests.preview({
        workspace,
        entity_id: entityId,
        structural_changes: changes
      });
      held.current = { changes, preview };
      setDraft(held.current);
    });
    queue.current = work.catch(() => undefined);
    return work.finally(() => setBusy(count => count - 1));
  };
  const stage = (change: StructuralChange) => {
    setBusy(count => count + 1);
    const work = queue.current.then(async () => {
      const changes = [...held.current.changes, change];
      const preview = await api.changeRequests.preview({
        workspace,
        entity_id: entityId,
        structural_changes: changes
      });
      held.current = { changes, preview };
      setDraft(held.current);
    });
    queue.current = work.catch(() => undefined);
    return work.finally(() => setBusy(count => count - 1));
  };
  const assets = usePreviewThumbnails(workspace, draft.preview?.assets ?? []);
  const preview = draft.preview && { ...draft.preview, assets };
  return { changes: draft.changes, preview, stage, replace, refresh, busy: busy > 0 };
};

export const StructuralEditContext = createContext<ReturnType<typeof useStructuralDraft> | null>(
  null
);
export const useStructuralEdits = () => useContext(StructuralEditContext);
