export type Mode = "signIn" | "signUp";
export type Step =
  | "credentials"
  | "otp"
  | "twoFactor"
  | "forgotEmail"
  | "forgotReset";
export type TwoFactorMethod = "totp" | "backup";

export interface AuthCapabilities {
  socialProviders: Array<"google">;
  emailDelivery: "console" | "email";
}

export const OTP_LENGTH = 6;
export const RESEND_COOLDOWN_SECONDS = 60;
export const MIN_PASSWORD_LENGTH = 8;

export const linkButtonClassName =
  "inline-flex min-h-10 items-center justify-center text-sm text-muted-foreground transition-[color,scale] duration-[var(--dur-base)] ease-[var(--ease-out)] hover:text-foreground hover:underline active:scale-[var(--press-scale)]";

export function isEmailNotVerified(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  const code = error.code?.toUpperCase() ?? "";
  const message = error.message?.toLowerCase() ?? "";
  return (
    code === "EMAIL_NOT_VERIFIED" ||
    message.includes("email not verified") ||
    message.includes("email verification")
  );
}
