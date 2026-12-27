// The expected patches are literal replacements in checked-in examples.
// Live grading compares bytes. Only the offline fixture tests execute these.
function repair(id, requirement, policy, service, examples) {
  const source = (prefix, [line]) => prefix + line + "\n";
  const fixed = (prefix, [line, from, to]) =>
    prefix + line.replace(from, to) + "\n";
  const link = 'import {rule} from "./policy.mjs";\n';
  const tests = [
    'import assert from "node:assert/strict";',
    'import {test} from "node:test";',
    'import {run} from "./service.mjs";',
    ...examples.map(
      ([args, result], i) =>
        'test("sample ' +
        i +
        '",()=>assert.deepEqual(run(...' +
        JSON.stringify(args) +
        ")," +
        JSON.stringify(result) +
        "));",
    ),
    "",
  ];
  return {
    id,
    request:
      requirement +
      " 阅读 policy.mjs、service.mjs 和 service.test.mjs。修复这两个源码文件，每个文件只替换一个错误的运算符或函数名，保留其余字符和排版。不得修改测试。验收命令是 node --test service.test.mjs 。",
    inputs: {
      "policy.mjs": source("", policy),
      "service.mjs": source(link, service),
      "service.test.mjs": tests.join("\n"),
    },
    expected: {
      "policy.mjs": fixed("", policy),
      "service.mjs": fixed(link, service),
    },
    check: ["node", "--test", "service.test.mjs"],
  };
}

export const repairs = [
  repair(
    "36-parking-charge",
    "修复停车费计算。每次停放的前 15 分钟免费，超出部分每开始 30 分钟收 4 元，单次封顶 20 元。输入为非负整数分钟数组，返回所有停车费的总额。",
    [
      "export const rule = n => Math.max(0, Math.floor((n - 15) / 30)) * 4;",
      "floor",
      "ceil",
    ],
    [
      "export const run = stays => stays.reduce((fee, n) => fee + Math.max(20, rule(n)), 0);",
      "max",
      "min",
    ],
    [
      [[[]], 0],
      [[[0, 15, 16]], 4],
      [[[45, 46]], 12],
      [[[166, 240]], 40],
      [[[20, 75, 200]], 32],
    ],
  ),
  repair(
    "37-feed-selection",
    "修复栏目筛选。文章必须有全部指定标签，空标签条件接受所有文章。只返回匹配文章中发布时间最新的前 limit 个编号，按时间从新到旧。发布时间互不相同，limit 为非负整数，不改动原数组。",
    [
      "export const rule = (tags, required) => required.some(tag => tags.includes(tag));",
      "some",
      "every",
    ],
    [
      "export const run = (items, required, limit) => items.filter(i => rule(i.tags, required)).sort((a, b) => a.at === b.at ? 0 : a.at < b.at ? -1 : 1).slice(0, limit).map(i => i.id);",
      "<",
      ">",
    ],
    [
      [[[{ id: "M", at: 2, tags: ["art"] }], ["art", "music"], 2], []],
      [[[{ id: "L", at: 5, tags: [] }], [], 1], ["L"]],
      [
        [
          [
            { id: "D", at: 9, tags: ["a"] },
            { id: "E", at: 17, tags: ["a", "b"] },
          ],
          ["a"],
          1,
        ],
        ["E"],
      ],
      [
        [
          [
            { id: "A", at: 9, tags: ["a", "b"] },
            { id: "B", at: 6, tags: ["b", "a"] },
            { id: "C", at: 8, tags: ["a"] },
          ],
          ["a", "b"],
          2,
        ],
        ["A", "B"],
      ],
      [[[], [], 0], []],
    ],
  ),
  repair(
    "38-downtime-windows",
    "修复设备停机时段归并。输入为按开始时间升序排列的时间段列表，每段是起止分钟数对，开始早于结束，允许空列表。仅合并真正重叠的时间段，首尾恰好衔接的保留为两段。重叠或包含时保留最远终点，返回归并后的时段列表。",
    ["export const rule = (start, end) => start <= end;", "<=", "<"],
    [
      "export function run(ranges) {\n  const out = [];\n  for (const [a, b] of ranges) {\n    const last = out.at(-1);\n    if (last && rule(a, last[1])) last[1] = Math.min(last[1], b);\n    else out.push([a, b]);\n  }\n  return out;\n}",
      "min",
      "max",
    ],
    [
      [[[]], []],
      [
        [
          [
            [1, 5],
            [5, 7],
          ],
        ],
        [
          [1, 5],
          [5, 7],
        ],
      ],
      [
        [
          [
            [2, 9],
            [4, 6],
          ],
        ],
        [[2, 9]],
      ],
      [
        [
          [
            [1, 4],
            [3, 6],
            [5, 7],
            [7, 9],
            [10, 12],
          ],
        ],
        [
          [1, 7],
          [7, 9],
          [10, 12],
        ],
      ],
      [
        [
          [
            [3, 6],
            [3, 8],
            [9, 11],
          ],
        ],
        [
          [3, 8],
          [9, 11],
        ],
      ],
    ],
  ),
  repair(
    "39-meter-corrections",
    "修复仪表差额汇总。每条记录的 actual 为实测读数，只有 null 或缺失时才改用 estimate，实测零值有效。返回所有记录的最终读数减去各自基准 base 后的差额总和，负差额保留。输入读数和基准均为整数。",
    ["export const rule = row => row.actual || row.estimate;", "||", "??"],
    [
      "export const run = rows => rows.reduce((sum, row) => sum + rule(row) + row.base, 0);",
      "+ row.base",
      "- row.base",
    ],
    [
      [[[]], 0],
      [[[{ actual: 0, estimate: 17, base: 0 }]], 0],
      [[[{ actual: 4, estimate: 1, base: 6 }]], -2],
      [
        [
          [
            { actual: null, estimate: 7, base: 3 },
            { estimate: 8, base: 9 },
          ],
        ],
        3,
      ],
      [
        [
          [
            { actual: 0, estimate: 6, base: 7 },
            { actual: 12, estimate: 13, base: 5 },
          ],
        ],
        0,
      ],
    ],
  ),
  repair(
    "40-pickup-quorum",
    "修复提货审核。一个批次有多件商品，每件商品有需要的数量 need 和可用数量 stock。仅当库存数量不少于需求时该件商品可提。只返回所有商品均可提的非空批次编号，保持输入顺序。",
    ["export const rule = item => item.stock > item.need;", " > ", " >= "],
    [
      "export const run = batches => batches.filter(b => b.items.length && b.items.some(rule)).map(b => b.id);",
      "some",
      "every",
    ],
    [
      [[[{ id: "K", items: [] }]], []],
      [[[{ id: "A", items: [{ stock: 5, need: 5 }] }]], ["A"]],
      [
        [
          [
            {
              id: "B",
              items: [
                { stock: 6, need: 3 },
                { stock: 2, need: 3 },
              ],
            },
          ],
        ],
        [],
      ],
      [
        [
          [
            {
              id: "H",
              items: [
                { stock: 8, need: 3 },
                { stock: 2, need: 2 },
              ],
            },
            { id: "Y", items: [] },
            { id: "E", items: [{ stock: 3, need: 1 }] },
          ],
        ],
        ["H", "E"],
      ],
    ],
  ),
];
