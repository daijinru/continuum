import test from "node:test";
import assert from "node:assert/strict";
import { readTable } from "../packages/contracts/src/table-data.ts";

test("delimited tables retain quoted newlines, escaped quotes, tabs, leading zeroes and empty cells", () => {
  assert.deepEqual(
    readTable(
      '\ufeffid,note,extra\r\n007,"华东,订单""A""\r\n按月",\r\n\r\n008,=1+1,""\n',
      ",",
    ),
    [
      ["id", "note", "extra"],
      ["007", '华东,订单"A"\r\n按月', ""],
      ["008", "=1+1", ""],
    ],
  );
  assert.deepEqual(readTable('one\ttwo\r"\t"\t3', "\t"), [
    ["one", "two"],
    ["\t", "3"],
  ]);
  assert.deepEqual(readTable("单列\n42", ","), [["单列"], ["42"]]);
  for (const invalid of [
    "",
    ",\n,",
    'a,"unfinished',
    'a,"b"tail',
    "h1,h2\nvalue",
    "a,b\n1,2,3",
    'a,b"c',
  ])
    assert.equal(readTable(invalid, ","), undefined);
});
