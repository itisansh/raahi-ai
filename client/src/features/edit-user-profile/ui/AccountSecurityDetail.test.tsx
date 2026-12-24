// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccountSecurityDetail } from "./AccountSecurityDetail";

const mocks = vi.hoisted(() => ({
  verifyTotp: vi.fn(),
  refetch: vi.fn(),
  enable: vi.fn(),
  listAccounts: vi.fn(),
  toastAdd: vi.fn(),
  twoFactorEnabled: false,
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("qrcode", () => ({
  default: { toDataURL: vi.fn().mockResolvedValue("data:image/png;base64,abc") },
}));
vi.mock("@/components/ui/toast", () => ({
  toastManager: { add: mocks.toastAdd },
}));
vi.mock("@/lib/auth", () => ({
  authClient: {
    listAccounts: mocks.listAccounts,
    twoFactor: {
      enable: mocks.enable,
      verifyTotp: mocks.verifyTotp,
      disable: vi.fn(),
      generateBackupCodes: vi.fn(),
    },
    emailOtp: {
      sendVerificationOtp: vi.fn(),
      requestEmailChange: vi.fn(),
      changeEmail: vi.fn(),
      requestPasswordReset: vi.fn(),
      resetPassword: vi.fn(),
    },
    changePassword: vi.fn(),
  },
  useSession: () => ({
    data: {
      user: {
        id: "u1",
        email: "user@example.com",
        emailVerified: true,
        twoFactorEnabled: mocks.twoFactorEnabled,
      },
    },
    refetch: mocks.refetch,
  }),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.twoFactorEnabled = false;
  mocks.listAccounts.mockResolvedValue({
    data: [{ providerId: "credential" }],
    error: null,
  });
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    media: "",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(),
    onchange: null,
  }));
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function setInputValue(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(
    input,
    value,
  );
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

it("keeps showing the backup-codes step even after twoFactorEnabled flips to true", async () => {
  const onDone = vi.fn();
  mocks.enable.mockResolvedValue({
    data: {
      totpURI: "otpauth://totp/Raahi:user@example.com?secret=ABCDEF",
      backupCodes: ["CODE-1", "CODE-2"],
    },
    error: null,
  });
  mocks.verifyTotp.mockResolvedValue({ data: {}, error: null });
  mocks.refetch.mockImplementation(async () => {
    mocks.twoFactorEnabled = true;
    root.render(<AccountSecurityDetail view="twoFactor" onDone={onDone} />);
  });

  await act(async () => {
    root.render(<AccountSecurityDetail view="twoFactor" onDone={onDone} />);
  });

  const passwordInput = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => setInputValue(passwordInput, "secretpass"));
  const continueBtn = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "settings.profile.security.twoFactor.continue",
  )!;
  await act(async () => continueBtn.click());

  const codeInput = host.querySelector<HTMLInputElement>("input")!;
  await act(async () => setInputValue(codeInput, "123456"));
  const verifyBtn = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "settings.profile.security.twoFactor.verify",
  )!;
  await act(async () => verifyBtn.click());

  expect(host.textContent).toContain("settings.profile.security.twoFactor.backupHint");
  expect(host.textContent).toContain("CODE-1");
  expect(host.textContent).not.toContain("settings.profile.security.twoFactor.manageHint");

  const doneBtn = [...host.querySelectorAll("button")].find(
    (b) => b.textContent === "settings.profile.security.twoFactor.done",
  )!;
  await act(async () => doneBtn.click());
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("renders TwoFactorManage when twoFactorEnabled is already true on open", async () => {
  mocks.twoFactorEnabled = true;
  await act(async () => {
    root.render(<AccountSecurityDetail view="twoFactor" onDone={vi.fn()} />);
  });
  expect(host.textContent).toContain("settings.profile.security.twoFactor.manageHint");
});
