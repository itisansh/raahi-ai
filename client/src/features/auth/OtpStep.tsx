import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  OTPField,
  OTPFieldInput,
  OTPFieldSeparator,
} from "@/components/ui/otp-field";
import { Spinner } from "@/components/ui/spinner";
import { OTP_LENGTH, linkButtonClassName } from "./auth-form-shared";

interface OtpStepProps {
  email: string;
  emailDelivery?: "console" | "email";
  otp: string;
  pending: boolean;
  otpDisabled: boolean;
  resendIn: number;
  onOtpChange: (value: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  onResend: () => void;
  onBack: () => void;
}

export function OtpStep({
  email,
  emailDelivery,
  otp,
  pending,
  otpDisabled,
  resendIn,
  onOtpChange,
  onSubmit,
  onResend,
  onBack,
}: OtpStepProps) {
  const { t } = useTranslation("auth");

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4 wf-enter-stagger"
    >
      <div className="wf-enter flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-balance">
          {t("otp.title")}
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          {t(emailDelivery === "console" ? "otp.localSubtitle" : "otp.subtitle", {
            email,
          })}
        </p>
      </div>

      <div className="wf-enter flex flex-col gap-2">
        <span className="text-sm font-medium">{t("otp.label")}</span>
        <OTPField
          length={OTP_LENGTH}
          value={otp}
          onValueChange={onOtpChange}
          autoSubmit
          disabled={otpDisabled}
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

      <div className="wf-enter flex flex-col gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={pending || otp.length !== OTP_LENGTH}
          className="w-full gap-2"
        >
          {pending ? <Spinner className="size-4 animate-spin" /> : null}
          {t("otp.submit")}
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
          {t("otp.back")}
        </button>
      </div>
    </form>
  );
}
