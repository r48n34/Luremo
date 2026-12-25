import { useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw } from "lucide-react";
import { api } from "../../lib/tauri";
import type { UpdateCheckResult, UpdaterInfo } from "../../types";

function formatReleaseDate(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function UpdatesCard() {
  const [info, setInfo] = useState<UpdaterInfo | null>(null);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void api
      .getUpdaterInfo()
      .then((next) => {
        if (!cancelled) setInfo(next);
      })
      .catch(() => {
        if (!cancelled) setInfo(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleCheck = async () => {
    setChecking(true);
    setError(null);
    try {
      const next = await api.checkAppUpdate();
      setResult(next);
    } catch (err) {
      setError(String(err));
    } finally {
      setChecking(false);
    }
  };

  const openUrl = (url: string) => {
    void api.openExternalUrl(url).catch((err) => setError(String(err)));
  };

  const releasesUrl =
    result?.releasesUrl ?? info?.releasesUrl ?? "https://github.com/r48n34/Luremo/releases";
  const releaseDate = result ? formatReleaseDate(result.publishedAt) : null;

  return (
    <div className="aui-card">
      <div className="settings-row">
        <div className="settings-row-info">
          <div className="settings-row-title">App Version & Updates</div>
          <div className="settings-row-desc">
            Current version{" "}
            <code style={{ fontFamily: "var(--aui-font-mono)" }}>
              v{info?.currentVersion ?? "—"}
            </code>
            . Checks the latest production release on GitHub and links you to download it.
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            onClick={() => openUrl(releasesUrl)}
            title="Open GitHub Releases page"
          >
            <ExternalLink size={13} />
            Releases
          </button>
          <button
            type="button"
            className="aui-btn aui-btn-sm"
            disabled={checking}
            onClick={() => void handleCheck()}
          >
            <RefreshCw size={13} className={checking ? "spin" : undefined} />
            {checking ? "Checking..." : "Check for Updates"}
          </button>
        </div>
      </div>

      {result?.state === "upToDate" && (
        <div className="settings-row">
          <div className="settings-row-info">
            <div className="settings-row-desc">
              You are running the latest version (v{result.currentVersion}).
            </div>
          </div>
        </div>
      )}

      {result?.state === "noReleases" && (
        <div className="settings-row">
          <div className="settings-row-info">
            <div className="settings-row-desc">
              No published releases were found on GitHub yet.
            </div>
          </div>
        </div>
      )}

      {result?.state === "available" && result.latestVersion && (
        <div className="settings-row">
          <div className="settings-row-info">
            <div className="settings-row-title">
              Update available: v{result.latestVersion}
              {releaseDate && (
                <span
                  style={{
                    marginLeft: 8,
                    fontSize: 12,
                    fontWeight: 400,
                    opacity: 0.72,
                  }}
                >
                  ({releaseDate})
                </span>
              )}
            </div>
            <div className="settings-row-desc" style={{ whiteSpace: "pre-wrap" }}>
              {result.body ?? "A newer release is available to download from GitHub Releases."}
            </div>
          </div>
          <button
            type="button"
            className="aui-btn aui-btn-sm aui-btn-primary"
            onClick={() => openUrl(result.releaseUrl)}
          >
            <Download size={13} />
            Download Update
          </button>
        </div>
      )}

      {error && (
        <div className="settings-row">
          <div className="settings-row-info">
            <div className="settings-row-desc" style={{ color: "var(--aui-danger, #e5534b)" }}>
              {error}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
