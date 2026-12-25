export type PasswordStrengthLevel = "weak" | "fair" | "strong" | "very-strong";

export interface PasswordStrength {
  level: PasswordStrengthLevel;
  score: number; // 0..100
  label: string;
}

export function estimatePasswordStrength(password: string): PasswordStrength {
  if (!password) return { level: "weak", score: 0, label: "Enter a password" };
  let score = 0;
  if (password.length >= 8) score += 20;
  if (password.length >= 12) score += 20;
  if (password.length >= 16) score += 15;
  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 15;
  if (/\d/.test(password)) score += 15;
  if (/[^a-zA-Z0-9]/.test(password)) score += 15;
  score = Math.min(100, score);
  if (score >= 85) return { level: "very-strong", score, label: "Very strong" };
  if (score >= 60) return { level: "strong", score, label: "Strong" };
  if (score >= 35) return { level: "fair", score, label: "Fair" };
  return { level: "weak", score, label: "Weak" };
}

export function formatCompressionRatio(uncompressed: number, compressed: number): string {
  if (!Number.isFinite(uncompressed) || uncompressed <= 0) return "—";
  const pct = ((uncompressed - compressed) / uncompressed) * 100;
  if (pct <= 0.5) return "stored";
  return `-${Math.round(pct)}%`;
}

export function defaultArchiveOutputPath(firstInput: string, format: "zip" | "tar.gz"): string {
  const sep = firstInput.includes("\\") ? "\\" : "/";
  const idx = Math.max(firstInput.lastIndexOf("/"), firstInput.lastIndexOf("\\"));
  const dir = idx >= 0 ? firstInput.slice(0, idx) : "";
  const name = idx >= 0 ? firstInput.slice(idx + 1) : firstInput;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = format === "tar.gz" ? ".tar.gz" : ".zip";
  return dir ? `${dir}${sep}${stem}${ext}` : `${stem}${ext}`;
}
