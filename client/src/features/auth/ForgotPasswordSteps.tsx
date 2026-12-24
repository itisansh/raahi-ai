import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  OTPField,
  OTPFieldInput,
  OTPFieldSeparator,
} from "@/components/ui/otp-field";
import { Spinner } from "@/components/ui/spinner";
import {
  MIN_PASSWORD_LENGTH,
  OTP_LENGTH,
  linkButtonClassName,
} from "./auth-form-shared";

interface ForgotEmailStepProps {
  email: string;
  pending: boolean;
  onEmailChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onBack: () => void;
}

export function ForgotEmailStep({
  email,
  pending,
  onEmailChange,
  onSubmit,
  onBack,
}: ForgotEmailStepProps) {
  const { t } = useTranslation("auth");

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4 wf-enter-stagger"
    >
      <div className="wf-enter flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-balance">
          {t("forgotPassword.title")}
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          {t("forgotPassword.subtitle")}
        </p>
      </div>

      <label className="wf-enter flex flex-col gap-1.5 text-sm font-medium">
        {t("forgotPassword.email")}
        <Input
          type="email"
          value={email}
          onChange={(e) => onEmailChange(e.target.value)}
          autoComplete="email"
          required
        />
      </label>

      <div className="wf-enter flex flex-col gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={pending || !email.trim()}
          className="w-full gap-2"
        >
          {pending ? <Spinner className="size-4 animate-spin" /> : null}
          {t("forgotPassword.submit")}
        </Button>
        <button
          type="button"
          className={linkButtonClassName}
          onClick={onBack}
        >
          {t("forgotPassword.back")}
        </button>
      </div>
    </form>
  );
}

interface ForgotResetStepProps {
  email: string;
  emailDelivery?: "console" | "email";
  otp: string;
  newPassword: string;
  confirmPassword: string;
  pending: boolean;
  resendIn: number;
  onOtpChange: (value: string) => void;
  onNewPasswordChange: (value: string) => void;
  onConfirmPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onResend: () => void;
  onBack: () => void;
}

export function ForgotResetStep({
  email,
  emailDelivery,
  otp,
  newPassword,
  confirmPassword,
  pending,
  resendIn,
  onOtpChange,
  onNewPasswordChange,
  onConfirmPasswordChange,
  onSubmit,
  onResend,
  onBack,
}: ForgotResetStepProps) {
  const { t } = useTranslation("auth");

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4 wf-enter-stagger"
    >
      <div className="wf-enter flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-balance">
          {t("forgotPassword.otpTitle")}
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          {t(
            emailDelivery === "console"
              ? "otp.localSubtitle"
              : "forgotPassword.otpSubtitle",
            { email },
          )}
        </p>
      </div>

      <div className="wf-enter flex flex-col gap-2">
        <span className="text-sm font-medium">{t("otp.label")}</span>
        <OTPField
          length={OTP_LENGTH}
          value={otp}
          onValueChange={onOtpChange}
          disabled={pending}
          aria-label={t("otp.label")}
        >
          <OTPFieldInput />
          <OTPFieldInput aria-label={t("otp.slot", { n: 2 })} />
          <OTPFieldInput aria-label={t("otp.slot", { n: 3 })} />
          <OTPFieldSeparator />
          <OTPFieldInput aria-label={t("otp.slot", { n: 4 })} />
          <OTPFieldInput aria-label={t("otp.slot", { n: 5 })} />
          <OTPFieldInput aria-label={t("otp.slot", { n: 6 })} />
        </OTPField>
      </div>

      <label className="wf-enter flex flex-col gap-1.5 text-sm font-medium">
        {t("forgotPassword.newPassword")}
        <Input
          type="password"
          value={newPassword}
          onChange={(e) => onNewPasswordChange(e.target.value)}
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
        />
      </label>

      <label className="wf-enter flex flex-col gap-1.5 text-sm font-medium">
        {t("forgotPassword.confirmPassword")}
        <Input
          type="password"
          value={confirmPassword}
          onChange={(e) => onConfirmPasswordChange(e.target.value)}
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
        />
      </label>

      <div className="wf-enter flex flex-col gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={
            pending ||
            otp.length !== OTP_LENGTH ||
            !newPassword ||
            !confirmPassword
          }
          className="w-full gap-2"
        >
          {pending ? <Spinner className="size-4 animate-spin" /> : null}
          {t("forgotPassword.submitReset")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="lg"
          disabled={pending || resendIn > 0}
          onClick={onResend}
        >
          {resendIn > 0
            ? t("otp.resendIn", { seconds: resendIn })
            : t("otp.resend")}
        </Button>
        <button
          type="button"
          className={linkButtonClassName}
          onClick={onBack}
        >
          {t("forgotPassword.back")}
        </button>
      </div>
    </form>
  );
}
