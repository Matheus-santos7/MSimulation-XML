import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import { describe, it } from "vitest";
import { buildZip } from "../rules/zip.js";

/** Lê as entradas pelo diretório central, como um descompactador faz. */
function readZip(zip: Buffer): Record<string, string> {
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  const count = zip.readUInt16LE(end + 10);
  let pos = zip.readUInt32LE(end + 16);
  const files: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    assert.equal(zip.readUInt32LE(pos), 0x02014b50);
    const size = zip.readUInt32LE(pos + 20);
    const nameLen = zip.readUInt16LE(pos + 28);
    const local = zip.readUInt32LE(pos + 42);
    const name = zip.subarray(pos + 46, pos + 46 + nameLen).toString("utf-8");
    const dataStart = local + 30 + zip.readUInt16LE(local + 26);
    files[name] = inflateRawSync(zip.subarray(dataStart, dataStart + size)).toString("utf-8");
    pos += 46 + nameLen;
  }

  return files;
}

describe("buildZip", () => {
  it("should round-trip names (UTF-8) and contents through the central directory", () => {
    const xml = `<?xml version="1.0"?><nfe>${"x".repeat(5000)}&amp;ção</nfe>`;

    const zip = buildZip([
      { name: "2026-12-01_1200_a/Venda_venda.xml", content: xml },
      { name: "2026-12-01_1200_a/Devolução.xml", content: "<d/>" },
    ]);

    assert.deepEqual(readZip(zip), {
      "2026-12-01_1200_a/Venda_venda.xml": xml,
      "2026-12-01_1200_a/Devolução.xml": "<d/>",
    });
  });
});
