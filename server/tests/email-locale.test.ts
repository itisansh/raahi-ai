import { expect, it } from "vitest";
import { EMAIL_LANG_HEADER, resolveEmailLocale } from "../src/integrations/email/email-locale";

it("uses x-raahi-lang and falls back to accept-language without legacy header", () => {
  expect(EMAIL_LANG_HEADER).toBe("x-raahi-lang");
  expect(resolveEmailLocale(new Headers({ "x-raahi-lang": "en" }))).toBe("en");
  expect(resolveEmailLocale(new Headers({ "accept-language": "en-IN" }))).toBe("en");
});
