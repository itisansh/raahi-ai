import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "@/lib/api";
import {
  authClient,
  setTwoFactorRequiredHandler,
  signIn,
  signUp,
} from "@/lib/auth";
import { toastManager } from "@/components/ui/toast";
import { config } from "@/lib/config";
import { useRouter } from "@/lib/router";
import { credentialErrorKey } from "./auth-error";
import {
  type AuthCapabilities,
  MIN_PASSWORD_LENGTH,
  type Mode,
  OTP_LENGTH,
  RESEND_COOLDOWN_SECONDS,
  type Step,
  type TwoFactorMethod,
  isEmailNotVerified,
} from "./auth-form-shared";
import { CredentialsStep } from "./CredentialsStep";
import { ForgotEmailStep, ForgotResetStep } from "./ForgotPasswordSteps";
import { OtpStep } from "./OtpStep";
import { TwoFactorStep } from "./TwoFactorStep";

export function AuthForm() {
  const { t } = useTranslation("auth");
  const { navigate } = useRouter();
  const signUpPromiseRef = useRef<Promise<unknown> | null>(null);
  const capabilities = useQuery({
    queryKey: ["auth", "capabilities"],
    queryFn: () => apiFetch<AuthCapabilities>("/api/auth/capabilities"),
  });

  const [mode, setMode] = useState<Mode>("signIn");
  const [step, setStep] = useState<Step>("credentials");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [otp, setOtp] = useState("");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [twoFactorMethod, setTwoFactorMethod] =
    useState<TwoFactorMethod>("totp");
  const [pending, setPending] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  const isSignUp = mode === "signUp";

  useEffect(() => {
    const enterTwoFactorStep = () => {
      setTwoFactorCode("");
      setTwoFactorMethod("totp");
      setStep("twoFactor");
      setPending(false);
    };
    setTwoFactorRequiredHandler(enterTwoFactorStep);
    return () => setTwoFactorRequiredHandler(null);
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const id = window.setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [resendIn]);

  function showAuthError(description?: string) {
    toastManager.add({
      title: t("errors.toastTitle"),
      description: description ?? t("errors.generic"),
      type: "error",
    });
  }

  function enterOtpStep() {
    setOtp("");
    setStep("otp");
    setResendIn(RESEND_COOLDOWN_SECONDS);
  }

  function enterForgotEmail() {
    setMode("signIn");
    setStep("forgotEmail");
    setOtp("");
    setNewPassword("");
    setConfirmPassword("");
    setResendIn(0);
  }

  function enterForgotReset() {
    setOtp("");
    setNewPassword("");
    setConfirmPassword("");
    setStep("forgotReset");
    setResendIn(RESEND_COOLDOWN_SECONDS);
  }

  async function refreshSessionAndNavigate() {
    await authClient.getSession({ query: { disableCookieCache: true } });
    if (window.location.pathname === "/signin") {
      navigate("/");
    }
  }

  async function sendOtp(options?: { announce?: boolean }) {
    const result = await authClient.emailOtp.sendVerificationOtp({
      email,
      type: "email-verification",
    });
    if (result.error) {
      showAuthError(t("errors.otpSend"));
      return false;
    }
    setResendIn(RESEND_COOLDOWN_SECONDS);
    if (options?.announce) {
      toastManager.add({ title: t("otp.sent"), type: "success" });
    }
    return true;
  }

  async function sendForgotPasswordOtp(options?: { announce?: boolean }) {
    const result = await authClient.emailOtp.requestPasswordReset({ email });
    if (result.error) {
      showAuthError(t("errors.otpSend"));
      return false;
    }
    setResendIn(RESEND_COOLDOWN_SECONDS);
    if (options?.announce) {
      toastManager.add({ title: t("otp.sent"), type: "success" });
    }
    return true;
  }

  async function submitCredentials(e: React.FormEvent) {
    e.preventDefault();
    if (isSignUp && password.length < MIN_PASSWORD_LENGTH) {
      showAuthError(t("errors.passwordTooShort"));
      return;
    }

    if (isSignUp) {
      // Better Auth sends the verification OTP automatically (sendOnSignUp: true).
      enterOtpStep();
      setPending(true);
      const promise = signUp.email({ name, email, password });
      signUpPromiseRef.current = promise;
      try {
        const result = await promise;
        if (result.error) {
          backToCredentials();
          showAuthError(
            t(`errors.${credentialErrorKey(result.error)}`, {
              origin: config.baseUrl,
            }),
          );
          return;
        }
      } catch (error) {
        backToCredentials();
        showAuthError(
          t(error instanceof TypeError ? "errors.connection" : "errors.generic", {
            origin: config.baseUrl,
          }),
        );
        return;
      } finally {
        if (signUpPromiseRef.current === promise) {
          signUpPromiseRef.current = null;
        }
        setPending(false);
      }
      return;
    }

    setPending(true);
    try {
      const result = await signIn.email({ email, password });
      if (result.error) {
        if (isEmailNotVerified(result.error)) {
          enterOtpStep();
          await sendOtp();
          return;
        }
        showAuthError(
          t(`errors.${credentialErrorKey(result.error)}`, {
            origin: config.baseUrl,
          }),
        );
        return;
      }
      await refreshSessionAndNavigate();
    } catch (error) {
      showAuthError(
        t(error instanceof TypeError ? "errors.connection" : "errors.generic", {
          origin: config.baseUrl,
        }),
      );
    } finally {
      setPending(false);
    }
  }

  async function submitForgotEmail(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setPending(true);
    try {
      const ok = await sendForgotPasswordOtp();
      if (ok) enterForgotReset();
    } catch {
      showAuthError(t("errors.otpSend"));
    } finally {
      setPending(false);
    }
  }

  async function submitForgotReset(e: React.FormEvent) {
    e.preventDefault();
    if (otp.length !== OTP_LENGTH) return;
    if (newPassword !== confirmPassword) {
      showAuthError(t("errors.passwordMismatch"));
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      showAuthError(t("errors.passwordTooShort"));
      return;
    }

    setPending(true);
    try {
      const result = await authClient.emailOtp.resetPassword({
        email,
        otp,
        password: newPassword,
      });
      if (result.error) {
        showAuthError(t("errors.passwordResetFailed"));
        setOtp("");
        return;
      }
      toastManager.add({ title: t("forgotPassword.done"), type: "success" });
      setPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setOtp("");
      setStep("credentials");
      setMode("signIn");
      setResendIn(0);
    } catch {
      showAuthError(t("errors.passwordResetFailed"));
      setOtp("");
    } finally {
      setPending(false);
    }
  }

  async function resendForgotPasswordOtp() {
    if (resendIn > 0 || pending) return;
    setPending(true);
    try {
      await sendForgotPasswordOtp({ announce: true });
    } catch {
      showAuthError(t("errors.otpSend"));
    } finally {
      setPending(false);
    }
  }

  async function submitOtp(e: React.FormEvent) {
    e.preventDefault();
    if (otp.length !== OTP_LENGTH) return;
    setPending(true);
    try {
      if (signUpPromiseRef.current) {
        const signUpResult = (await signUpPromiseRef.current) as
          | { error?: unknown }
          | undefined;
        if (signUpResult?.error) return;
      }
      const result = await authClient.emailOtp.verifyEmail({ email, otp });
      if (result.error) {
        showAuthError(t("errors.otpInvalid"));
        setOtp("");
        return;
      }
      await refreshSessionAndNavigate();
    } catch {
      showAuthError(t("errors.otpInvalid"));
      setOtp("");
    } finally {
      setPending(false);
    }
  }

  async function resendOtp() {
    if (resendIn > 0 || pending) return;
    setPending(true);
    try {
      await sendOtp({ announce: true });
    } catch {
      showAuthError(t("errors.otpSend"));
    } finally {
      setPending(false);
    }
  }

  async function signInWithSocial(provider: "google") {
    setPending(true);
    try {
      const returnTo = `${window.location.origin}${window.location.pathname}${window.location.search}`;
      const result = await signIn.social({
        provider,
        callbackURL: returnTo,
        errorCallbackURL: returnTo,
      });
      if (result.error) {
        showAuthError(
          t(`errors.${credentialErrorKey(result.error)}`, {
            origin: config.baseUrl,
          }),
        );
      }
    } catch (error) {
      showAuthError(
        t(error instanceof TypeError ? "errors.connection" : "errors.generic", {
          origin: config.baseUrl,
        }),
      );
    } finally {
      setPending(false);
    }
  }

  async function submitTwoFactor(e: React.FormEvent) {
    e.preventDefault();
    const code = twoFactorCode.trim();
    if (!code) return;
    setPending(true);
    try {
      const result =
        twoFactorMethod === "backup"
          ? await authClient.twoFactor.verifyBackupCode({ code })
          : await authClient.twoFactor.verifyTotp({ code });
      if (result.error) {
        showAuthError(t("errors.twoFactorInvalid"));
        setTwoFactorCode("");
        return;
      }
      await refreshSessionAndNavigate();
    } catch {
      showAuthError(t("errors.twoFactorInvalid"));
      setTwoFactorCode("");
    } finally {
      setPending(false);
    }
  }

  function switchMode() {
    signUpPromiseRef.current = null;
    setMode(isSignUp ? "signIn" : "signUp");
    setStep("credentials");
    setOtp("");
    setTwoFactorCode("");
    setNewPassword("");
    setConfirmPassword("");
    setResendIn(0);
  }

  function backToCredentials() {
    signUpPromiseRef.current = null;
    setStep("credentials");
    setOtp("");
    setTwoFactorCode("");
    setNewPassword("");
    setConfirmPassword("");
    setResendIn(0);
  }

  if (step === "twoFactor") {
    return (
      <TwoFactorStep
        method={twoFactorMethod}
        code={twoFactorCode}
        pending={pending}
        onCodeChange={setTwoFactorCode}
        onToggleMethod={() => {
          setTwoFactorMethod((m) => (m === "totp" ? "backup" : "totp"));
          setTwoFactorCode("");
        }}
        onSubmit={submitTwoFactor}
        onBack={backToCredentials}
      />
    );
  }

  if (step === "forgotEmail") {
    return (
      <ForgotEmailStep
        email={email}
        pending={pending}
        onEmailChange={setEmail}
        onSubmit={submitForgotEmail}
        onBack={backToCredentials}
      />
    );
  }

  if (step === "forgotReset") {
    return (
      <ForgotResetStep
        email={email}
        emailDelivery={capabilities.data?.emailDelivery}
        otp={otp}
        newPassword={newPassword}
        confirmPassword={confirmPassword}
        pending={pending}
        resendIn={resendIn}
        onOtpChange={setOtp}
        onNewPasswordChange={setNewPassword}
        onConfirmPasswordChange={setConfirmPassword}
        onSubmit={submitForgotReset}
        onResend={() => void resendForgotPasswordOtp()}
        onBack={enterForgotEmail}
      />
    );
  }

  if (step === "otp") {
    return (
      <OtpStep
        email={email}
        emailDelivery={capabilities.data?.emailDelivery}
        otp={otp}
        pending={pending}
        otpDisabled={pending && !signUpPromiseRef.current}
        resendIn={resendIn}
        onOtpChange={setOtp}
        onSubmit={submitOtp}
        onResend={() => void resendOtp()}
        onBack={backToCredentials}
      />
    );
  }

  return (
    <CredentialsStep
      isSignUp={isSignUp}
      name={name}
      email={email}
      password={password}
      pending={pending}
      showGoogleButton={Boolean(
        capabilities.data?.socialProviders.includes("google"),
      )}
      onNameChange={setName}
      onEmailChange={setEmail}
      onPasswordChange={setPassword}
      onSubmit={submitCredentials}
      onForgotPassword={enterForgotEmail}
      onGoogleSignIn={() => void signInWithSocial("google")}
      onSwitchMode={switchMode}
    />
  );
}
