// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthForm } from "./AuthForm";

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  signUpEmail: vi.fn(),
  sendVerificationOtp: vi.fn(),
  verifyEmail: vi.fn(),
  getSession: vi.fn(),
  toastAdd: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("@/lib/api", () => ({
  apiFetch: mocks.apiFetch,
}));
vi.mock("@/lib/auth", () => ({
  authClient: {
    emailOtp: {
      sendVerificationOtp: mocks.sendVerificationOtp,
      verifyEmail: mocks.verifyEmail,
      requestPasswordReset: vi.fn(),
      resetPassword: vi.fn(),
    },
    twoFactor: {
      verifyBackupCode: vi.fn(),
      verifyTotp: vi.fn(),
    },
    getSession: mocks.getSession,
  },
  setTwoFactorRequiredHandler: vi.fn(),
  signIn: { email: vi.fn(), social: vi.fn() },
  signUp: { email: mocks.signUpEmail },
}));
vi.mock("@/components/ui/toast", () => ({
  toastManager: { add: mocks.toastAdd },
}));
vi.mock("@/lib/router", () => ({
  useRouter: () => ({ navigate: mocks.navigate }),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

async function render() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <AuthForm />
      </QueryClientProvider>,
    );
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
    input,
    value,
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("hides Google button and divider when Google provider is disabled", async () => {
  mocks.apiFetch.mockResolvedValue({
    socialProviders: [],
    emailDelivery: "console",
  });
  await render();
  expect(host.textContent).not.toContain("social.google");
  expect(host.textContent).not.toContain("social.divider");
});

it("shows Google button and divider when Google provider is enabled", async () => {
  mocks.apiFetch.mockResolvedValue({
    socialProviders: ["google"],
    emailDelivery: "console",
  });
  await render();
  expect(host.textContent).toContain("social.google");
  expect(host.textContent).toContain("social.divider");
});

it("signs up without sending a duplicate OTP and clears signUpPromiseRef in finally", async () => {
  mocks.apiFetch.mockResolvedValue({
    socialProviders: [],
    emailDelivery: "console",
  });
  mocks.signUpEmail.mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
  let finishVerify!: (value: unknown) => void;
  mocks.verifyEmail.mockImplementation(
    () => new Promise((resolve) => { finishVerify = resolve; }),
  );
  mocks.getSession.mockResolvedValue({ data: null });

  await render();

  const switchBtn = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "signIn.switch",
  )!;
  await act(async () => switchBtn.click());

  const inputs = [...host.querySelectorAll("input")];
  await act(async () => {
    setInputValue(inputs[0]!, "Test User");
    setInputValue(inputs[1]!, "test@example.com");
    setInputValue(inputs[2]!, "password123");
  });

  const form = host.querySelector("form")!;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });

  expect(mocks.signUpEmail).toHaveBeenCalledTimes(1);
  expect(mocks.sendVerificationOtp).not.toHaveBeenCalled();

  const otpInputs = [...host.querySelectorAll<HTMLInputElement>("input")];
  expect(otpInputs.length).toBeGreaterThanOrEqual(6);
  expect(otpInputs[0]!.disabled).toBe(false);

  // Fill OTP inputs and submit verifyEmail; signUpPromiseRef was cleared so inputs disable while in flight.
  await act(async () => {
    for (let i = 0; i < 6; i++) {
      setInputValue(otpInputs[i]!, String(i + 1));
    }
  });
  await act(async () => {
    host.querySelector("form")!.dispatchEvent(
      new Event("submit", { bubbles: true, cancelable: true }),
    );
  });

  const otpInputsWhileVerifying = [...host.querySelectorAll<HTMLInputElement>("input")];
  expect(otpInputsWhileVerifying[0]!.disabled).toBe(true);

  await act(async () => finishVerify({ data: {}, error: null }));
});
