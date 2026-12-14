// Copyright (c) 2026 Rahul Sharma and Nethos contributors
// SPDX-License-Identifier: MIT

import { useEffect, useState } from 'react';
import { api, type ModelCatalog } from './api';

const pending = new Map<string | undefined, Promise<ModelCatalog>>();
function readModels(project?: string) {
  const reading = pending.get(project);
  if (reading) return reading;
  const request = api.models(true, project).finally(() => { pending.delete(project); });
  pending.set(project, request);
  return request;
}

/** Refresh an open picker when the user returns from updating a provider. */
export function useModelCatalog(enabled: boolean, project?: string) {
  const [catalog, setCatalog] = useState<ModelCatalog>();
  const [error, setError] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const load = () => {
      setError(undefined);
      readModels(project).then(
        result => { if (active) setCatalog(result); },
        () => { if (active) setError('Couldn’t refresh the local model list.'); },
      );
    };
    load();
    window.addEventListener('focus', load);
    return () => { active = false; window.removeEventListener('focus', load); };
  }, [enabled, attempt, project]);
  return { catalog, error, retry: () => setAttempt(n => n + 1) };
}
