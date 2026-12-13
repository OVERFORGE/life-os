export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: "Too short" | "Weak" | "Fair" | "Good" | "Strong";
  hasMinLength: boolean;
  hasMixedChars: boolean;
  hasExtraStrength: boolean;
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const pw = password || "";
  const hasMinLength = pw.length >= 6;
  const hasMixedChars = /[a-zA-Z]/.test(pw) && /\d/.test(pw);
  const hasUpperAndLower = /[a-z]/.test(pw) && /[A-Z]/.test(pw);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pw);
  const hasExtraStrength = pw.length >= 10 && (hasSymbol || hasUpperAndLower);

  if (pw.length === 0 || !hasMinLength) {
    return {
      score: pw.length === 0 ? 0 : 1,
      label: "Too short",
      hasMinLength,
      hasMixedChars,
      hasExtraStrength,
    };
  }

  let points = 1;
  if (pw.length >= 8) points += 1;
  if (hasMixedChars) points += 1;
  if (hasUpperAndLower || hasSymbol || pw.length >= 12) points += 1;

  const score = Math.min(4, Math.max(1, points)) as 1 | 2 | 3 | 4;
  const labelMap: Record<1 | 2 | 3 | 4, PasswordStrengthResult["label"]> = {
    1: "Weak",
    2: "Fair",
    3: "Good",
    4: "Strong",
  };

  return {
    score,
    label: labelMap[score],
    hasMinLength,
    hasMixedChars,
    hasExtraStrength,
  };
}

export function validatePasswordForm(input: {
  hasPassword: boolean;
  oldPassword: string;
  newPassword: string;
  confirmPassword: string;
}): { ok: boolean; error?: string } {
  const { hasPassword, oldPassword, newPassword, confirmPassword } = input;

  if (hasPassword && !oldPassword) {
    return { ok: false, error: "Enter your current password." };
  }
  if (!newPassword || newPassword.length < 6) {
    return { ok: false, error: "New password must be at least 6 characters." };
  }
  if (newPassword.length > 128) {
    return { ok: false, error: "New password must be 128 characters or fewer." };
  }
  if (newPassword !== confirmPassword) {
    return { ok: false, error: "New passwords do not match." };
  }
  if (hasPassword && oldPassword === newPassword) {
    return { ok: false, error: "Choose a different password from your current one." };
  }

  return { ok: true };
}
