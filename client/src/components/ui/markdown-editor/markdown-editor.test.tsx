// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MarkdownEditor } from "./markdown-editor";

const mocks = vi.hoisted(() => ({
  onUpload: null as ((file: File) => Promise<string>) | null,
}));

vi.mock("@milkdown/crepe", () => {
  class MockCrepe {
    static Feature = {
      Latex: "latex",
      CodeMirror: "codemirror",
      Table: "table",
      AI: "ai",
      Toolbar: "toolbar",
      TopBar: "topbar",
      Placeholder: "placeholder",
      BlockEdit: "blockedit",
      ImageBlock: "imageblock",
    };
    constructor(config: {
      featureConfigs: {
        imageblock: { onUpload: (file: File) => Promise<string> };
      };
    }) {
      mocks.onUpload = config.featureConfigs.imageblock.onUpload;
    }
    on() {}
    getMarkdown() {
      return "";
    }
  }
  return { Crepe: MockCrepe };
});

vi.mock("@milkdown/react", () => ({
  MilkdownProvider: ({ children }: { children: React.ReactNode }) => children,
  Milkdown: () => null,
  useEditor: (factory: (root: HTMLElement) => unknown) => {
    factory(document.createElement("div"));
    return {};
  },
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.onUpload = null;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("rethrows the original upload error instead of masking it as note_image_too_large", async () => {
  const networkError = new Error("server_500");
  const onImageError = vi.fn();
  const onUploadImage = vi.fn().mockRejectedValue(networkError);

  await act(async () => {
    root.render(
      <MarkdownEditor
        onUploadImage={onUploadImage}
        onImageError={onImageError}
      />,
    );
  });

  const file = new File([new Uint8Array([1, 2, 3])], "photo.png", {
    type: "image/png",
  });

  await expect(mocks.onUpload!(file)).rejects.toBe(networkError);
  expect(onImageError).toHaveBeenCalledWith(networkError);
});
