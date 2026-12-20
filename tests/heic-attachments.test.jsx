import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AttachmentList } from "../src/components/ItemColumn";
import { uploadAttachment } from "../src/lib/data";
import { getAttachmentKind } from "../src/lib/media";
import { supabase } from "../src/lib/supabase";

vi.mock("../src/lib/supabase", () => ({
  supabase: { storage: { from: vi.fn() }, from: vi.fn() },
}));

it.each(["image/heic", "image/heif", "", "application/octet-stream"])(
  "stores HEIC bytes and the original filename for browser type '%s'",
  async (type) => {
    const upload = vi.fn().mockResolvedValue({ error: null });
    supabase.storage.from.mockReturnValue({ upload });
    supabase.from.mockReturnValue({
      insert: data => ({ select: () => ({ single: () => ({ data }) }) }),
    });
    const file = new File([new Uint8Array([0, 255, 1])], "My Photo.HEIC", { type });
    const row = await uploadAttachment({
      workspaceId: "w", propertyId: "p", itemId: "i", file, kind: getAttachmentKind(file),
    });
    const [path, body] = upload.mock.calls[0];
    expect(body.type).toBe("image/heic");
    expect(await body.arrayBuffer()).toEqual(await file.arrayBuffer());
    expect(row).toMatchObject({
      kind: "photo", mime_type: "image/heic", file_name: file.name, storage_path: path,
    });
  },
);

it("offers a signed HEIC download while keeping JPEG thumbnails", () => {
  const html = renderToStaticMarkup(<AttachmentList
    attachments={[
      { id: "1", storage_path: "a", file_name: "Photo.HEIC", mime_type: "image/heic" },
      { id: "2", storage_path: "b", file_name: "Photo.jpg", mime_type: "image/jpeg" },
    ]}
    mediaUrls={{ a: "https://storage.example/a?token=abc", b: "https://storage.example/b" }}
  />);
  expect(html).toContain('href="https://storage.example/a?token=abc&amp;download=Photo.HEIC"');
  expect(html).toContain("Download Photo.HEIC");
  expect(html.match(/<img /g)).toHaveLength(1);
  expect(html).toContain('src="https://storage.example/b"');
});
