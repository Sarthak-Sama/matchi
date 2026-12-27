import { useCallback, useEffect, useState } from "react";

import { accountMessage } from "../../../../lib/account";

// data stays null until it has loaded, also after a failure.
export function useLoaded<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setError(null);
    try {
      setData(await load());
    } catch (err) {
      setError(accountMessage(err));
    }
  }, [load]);
  useEffect(() => void reload(), [reload]);
  return { data, setData, error, reload };
}
