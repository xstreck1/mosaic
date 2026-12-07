"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { exportPDF } = require("../static/rasterizer.js");

const pattern = {
  columns: 5, rows: 5, cells: Array(25).fill(0), palette: ["#0080FF"],
  width_cm: 2.54, height_cm: 5.08
};

test("PDF preserves physical size and has valid stream and object offsets", () => {
  const pdf = exportPDF(pattern);
  assert.match(pdf, /\/MediaBox \[0 0 72 144\]/);
  const [, length, stream] = pdf.match(/\/Length (\d+) >>\nstream\n([\s\S]*?)endstream/);
  assert.equal(Buffer.byteLength(stream), Number(length));
  const xref = Number(pdf.match(/startxref\n(\d+)/)[1]);
  assert.equal(pdf.slice(xref, xref + 4), "xref");
  const entries = Array.from(pdf.slice(xref).matchAll(/^(\d{10}) 00000 n /gm));
  assert.equal(entries.length, 4);
  entries.forEach(([_, offset], i) => assert.ok(pdf.startsWith(`${i + 1} 0 obj\n`, Number(offset))));
});

test("PDF skips clear cells in both the artwork and the grid", () => {
  const alphas = Array(25).fill(0);
  alphas[7] = 255;
  const pdf = exportPDF({ ...pattern, alphas, show_grid: true });
  assert.deepEqual(pdf.match(/^.* re$/gm), ["2 1 1 1 re", "2 1 1 1 re"]);
  assert.match(pdf, /0 0\.50196078 1 rg/);
  assert.throws(() => exportPDF({ ...pattern, alphas: [255] }), /opacity/i);
});
