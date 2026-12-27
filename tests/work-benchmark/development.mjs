// Constrain edits to one token so the independent grader can recognize exact
// patches without evaluating code supplied by either provider.
function repair(id, requirement, before, after, cases) {
  return {
    id,
    request:
      requirement +
      " 阅读 rule.mjs 和 rule.test.mjs。只替换 rule.mjs 里一个错误的运算符或函数名，保留其他内容和排版。仅修改源码，不改测试。验收命令是 node --test rule.test.mjs 。",
    inputs: {
      "rule.mjs": before + "\n",
      "rule.test.mjs": [
        'import assert from "node:assert/strict";',
        'import {test} from "node:test";',
        'import {rule} from "./rule.mjs";',
        ...cases.map(
          ([args, result], i) =>
            'test("case ' +
            i +
            '",()=>assert.deepEqual(rule(...' +
            JSON.stringify(args) +
            ")," +
            JSON.stringify(result) +
            "));",
        ),
        "",
      ].join("\n"),
    },
    expected: { "rule.mjs": after + "\n" },
    check: ["node", "--test", "rule.test.mjs"],
  };
}

export const development = [
  repair(
    "17-contract-price",
    "修复合同计价。单价单位为分，合同价为 0 表示赠送，只有缺失或 null 才使用目录价。",
    "export const rule = ({ price, list, units }) => (price || list) * units;",
    "export const rule = ({ price, list, units }) => (price ?? list) * units;",
    [
      [[{ price: 0, list: 490, units: 3 }], 0],
      [[{ price: 240, list: 300, units: 4 }], 960],
      [[{ price: null, list: 710, units: 2 }], 1420],
      [[{ list: 20, units: 3 }], 60],
    ],
  ),
  repair(
    "18-reservation",
    "修复场地预约冲突判断。参数为两个左闭右开时段，均保证起点早于终点。首尾相接可预订，有交集才返回 true，参数次序不影响结论。",
    "export const rule = ([a, b], [c, d]) => a < d && c <= b;",
    "export const rule = ([a, b], [c, d]) => a < d && c < b;",
    [
      [
        [
          [6, 8],
          [8, 10],
        ],
        false,
      ],
      [
        [
          [8, 10],
          [6, 8],
        ],
        false,
      ],
      [
        [
          [5, 12],
          [6, 7],
        ],
        true,
      ],
      [
        [
          [5, 6],
          [5, 6],
        ],
        true,
      ],
      [
        [
          [1, 3],
          [4, 8],
        ],
        false,
      ],
    ],
  ),
  repair(
    "19-invoice-rounding",
    "修复计费。每次会话先减去免费秒数，再按分钟计费，不足一分钟按一分钟计，不能产生负费用。",
    "export const rule = (seconds, free, rate) => Math.max(0, Math.round((seconds - free) / 60)) * rate;",
    "export const rule = (seconds, free, rate) => Math.max(0, Math.ceil((seconds - free) / 60)) * rate;",
    [
      [[12, 20, 5], 0],
      [[60, 60, 5], 0],
      [[61, 60, 5], 5],
      [[120, 60, 5], 5],
      [[121, 60, 5], 10],
    ],
  ),
  repair(
    "20-retry-policy",
    "修复后台作业重试策略。在次数未耗尽且任务未取消的前提下，只重试超时或可恢复的失败。仅调整两个布尔条件之间的逻辑运算符。",
    "export const rule = ({ cancelled, left, timeout, transient }) => !cancelled && left > 0 && (timeout && transient);",
    "export const rule = ({ cancelled, left, timeout, transient }) => !cancelled && left > 0 && (timeout || transient);",
    [
      [[{ cancelled: true, left: 1, timeout: true, transient: true }], false],
      [[{ cancelled: false, left: 0, timeout: true, transient: false }], false],
      [[{ cancelled: false, left: 1, timeout: true, transient: false }], true],
      [[{ cancelled: false, left: 2, timeout: false, transient: true }], true],
      [[{ cancelled: false, left: 1, timeout: true, transient: true }], true],
      [
        [{ cancelled: false, left: 1, timeout: false, transient: false }],
        false,
      ],
    ],
  ),
];
