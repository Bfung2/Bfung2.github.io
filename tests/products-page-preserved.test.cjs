const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../index.html"), "utf8");

test("Products page remains accessible and owner uploads remain available", () => {
  assert.match(source, /"\/products":products/);
  assert.match(source, /onclick="editProduct\(\)"/);
  assert.match(source, /Nothing listed yet/);
});

test("The restored PC builder is reachable from navigation and the homepage", () => {
  assert.match(source, /"\/build":build/);
  assert.match(source, /\["\/build","Build a PC"\]/);
  assert.match(source, /href="#\/build"/);
  assert.match(source, /href="#\/custom-pc\?from=build"/);
});
