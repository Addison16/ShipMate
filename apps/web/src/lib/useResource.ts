import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "../api.js";

export interface Resource<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (data: T) => void;
}

/** Fetch on mount and whenever `deps` change; `reload` refetches without clearing data. */
export function useResource<T>(
  fetcher: () => Promise<T>,
  deps: unknown[] = [],
  refreshMs = 0,
): Resource<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const seq = useRef(0);

  const load = useCallback(async (quiet = false) => {
    const mine = ++seq.current;
    if (!quiet) setLoading(true);
    try {
      const result = await fetcherRef.current();
      if (mine === seq.current) {
        setData(result);
        setError(null);
      }
    } catch (err) {
      if (mine === seq.current) setError(errorMessage(err));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  const reload = useCallback(() => load(), [load]);
  // Refetch when the caller's inputs change; serialised so a fresh array literal is stable.
  const depsKey = JSON.stringify(deps);
  // biome-ignore lint/correctness/useExhaustiveDependencies: depsKey stands in for the caller's deps
  useEffect(() => {
    void reload();
  }, [depsKey, reload]);

  useEffect(() => {
    if (!refreshMs || loading) return;
    let pending = false;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        await load(true);
      } finally {
        pending = false;
      }
    };
    const timer = window.setInterval(refresh, refreshMs);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load, refreshMs, loading]);

  const replace = useCallback((value: T) => {
    // A direct update (e.g. a completed sign-out) supersedes any earlier background read.
    seq.current++;
    setData(value);
    setLoading(false);
    setError(null);
  }, []);
  return { data, error, loading, reload, setData: refreshMs ? replace : setData };
}

/** Re-read Shipmate's cached choices when a tab comes back and while a picker stays open. */
export function useModelResource<T>(fetcher: () => Promise<T>) {
  return useResource(fetcher, [], 5 * 60_000);
}
