import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { type TwoFactorMethod, linkButtonClassName } from "./auth-form-shared";

interface TwoFactorStepProps {
  method: TwoFactorMethod;
  code: string;
  pending: boolean;
  onCodeChange: (value: string) => void;
  onToggleMethod: () => void;
  onSubmit: (e: React.FormEvent) => void;
  onBack: () => void;
}

export function TwoFactorStep({
  method,
  code,
  pending,
  onCodeChange,
  onToggleMethod,
  onSubmit,
  onBack,
}: TwoFactorStepProps) {
  const { t } = useTranslation("auth");

  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4 wf-enter-stagger"
    >
      <div className="wf-enter flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-balance">
          {t("twoFactor.title")}
        </h1>
        <p className="text-sm text-pretty text-muted-foreground">
          {method === "backup"
            ? t("twoFactor.backupSubtitle")
            : t("twoFactor.subtitle")}
        </p>
      </div>

      <label className="wf-enter flex flex-col gap-1.5 text-sm font-medium">
        {method === "backup" ? t("twoFactor.backupLabel") : t("twoFactor.label")}
        <Input
          type="text"
          inputMode={method === "backup" ? "text" : "numeric"}
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          className="tabular-nums"
          required
        />
      </label>

      <div className="wf-enter flex flex-col gap-2">
        <Button
          type="submit"
          size="lg"
          disabled={pending || !code.trim()}
          className="w-full gap-2"
        >
          {pending ? <Spinner className="size-4 animate-spin" /> : null}
          {t("twoFactor.submit")}
        </Button>
        <button
          type="button"
          className={linkButtonClassName}
          onClick={onToggleMethod}
        >
          {method === "backup" ? t("twoFactor.useApp") : t("twoFactor.useBackup")}
        </button>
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
