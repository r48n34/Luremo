import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AI_USAGE_ENABLED } from "./featureFlags";
import {
  AI_PROVIDERS,
  getAiProviderMeta,
  isUsageProviderConnected,
  type AiProviderId,
} from "./preferences";
import { useLocal } from "./workbench";

export function normalizeDisconnectedCli(raw: unknown): AiProviderId[] {
  if (!Array.isArray(raw)) return [];
  return AI_PROVIDERS.filter((item) => item.cli && raw.includes(item.id)).map((item) => item.id);
}

export function useUsageConnections(active: boolean) {
  const [disconnectedCli, setDisconnectedCli] = useLocal<AiProviderId[]>(
    "disconnectedUsageCli",
    [],
    normalizeDisconnectedCli,
  );
  const [keys, setKeys] = useState<string[] | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!AI_USAGE_ENABLED || !active) {
      setLoaded(false);
      return;
    }
    let cancelled = false;
    setError("");
    invoke<string[]>("usage_keys")
      .then((saved) => {
        if (cancelled) return;
        setKeys(saved);
        setLoaded(true);
      })
      .catch((err) => {
        if (!cancelled) setError(String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [active]);

  async function setConnection(provider: AiProviderId, connected: boolean, key = "") {
    if (!AI_USAGE_ENABLED) return;
    if (getAiProviderMeta(provider).cli) {
      // Usage access is local to this app. The CLI owns its sign-in.
      setDisconnectedCli((prev) =>
        connected ? prev.filter((id) => id !== provider) : [...prev, provider],
      );
      return;
    }
    await invoke("set_usage_key", { provider, key: connected ? key : null });
    setKeys((prev) => {
      const others = (prev ?? []).filter((id) => id !== provider);
      return connected ? [...others, provider] : others;
    });
  }

  function canRefresh(provider: AiProviderId) {
    if (!AI_USAGE_ENABLED) return false;
    const item = getAiProviderMeta(provider);
    // The toolbar can be used before the usage page first loads the key list.
    if (!item.cli && keys === null) return true;
    return isUsageProviderConnected(item, keys ?? [], disconnectedCli);
  }

  return { keys: loaded ? keys : null, disconnectedCli, error, setConnection, canRefresh };
}
