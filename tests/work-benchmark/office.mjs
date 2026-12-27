export const office = [
  {
    id: "09-meeting-followup",
    request: `根据 minutes.md 和 corrections.txt 整理 2027-06-10 收工时的行动清单。先读纪要，再依时间顺序应用补充消息。只有已确认的变更才生效，未提及的字段沿用原值。排除已完成或取消的事项，保留重新打开的事项。
提交 result.json，只有 open 数组。每项含 id、title（纪要原题）、owner（负责人）、due（YYYY-MM-DD）和 overdue（截止日早于 6 月 10 日为 true，否则为 false）。未指定的负责人或截止日填 null。按截止日升序，未指定日期放最后，同日或都没有日期按编号升序。`,
    inputs: {
      "minutes.md": `# 六月展会筹备会
2027-06-04 确认的行动项
- A1 设计海报 — 小钟负责，6 月 9 日前完成。
- A2 确认餐单 — 小秋负责，6 月 6 日交付。
- A3 租借音箱 — 小钟负责，6 月 7 日交付。
- A4 校对手册 — 小雨负责，6 月 8 日交付。
- A5 回收回执 — 小秋负责，6 月 10 日交付。
- A6 预订车辆 — 负责人待定，6 月 10 日交付。
- A7 整理问卷 — 小雨负责，日期待定。
`,
      "corrections.txt": `6 月 8 日：A2 已经完成。A3 因场地有设备取消。A1 确认延期到 6 月 12 日。
6 月 9 日：A5 已确认转给小钟。有人提议把 A4 延到 6 月 15 日，尚未批准。
6 月 10 日：A1 交期最终确定为 6 月 11 日。A2 因新增素食需求重新打开，原交期作废，待重新确定。A7 已完成。
`,
    },
    expected: {
      "result.json": {
        open: [
          {
            id: "A4",
            title: "校对手册",
            owner: "小雨",
            due: "2027-06-08",
            overdue: true,
          },
          {
            id: "A5",
            title: "回收回执",
            owner: "小钟",
            due: "2027-06-10",
            overdue: false,
          },
          {
            id: "A6",
            title: "预订车辆",
            owner: null,
            due: "2027-06-10",
            overdue: false,
          },
          {
            id: "A1",
            title: "设计海报",
            owner: "小钟",
            due: "2027-06-11",
            overdue: false,
          },
          {
            id: "A2",
            title: "确认餐单",
            owner: "小秋",
            due: null,
            overdue: false,
          },
        ],
      },
    },
  },
  {
    id: "10-launch-plan",
    request: `读取 plan.csv 和 calendar.txt，为产品发布排最早可行的工期。days 为整工作日数，起止日都计入。after 留空表示项目第一天即可开始，多个前置用 + 分隔，必须等全部完成后的下一个工作日才能开始。人手充足，允许并行。项目以 F 完成为准。
提交 result.json。tasks 数组按 id 升序，每项只有 id、start、finish，日期用 YYYY-MM-DD。criticalPath 是从开工到 F 的总工期最长的依赖链，按执行先后列出编号字符串。lateDays 为超过约定交付日的工作日数，不晚交填 0。`,
    inputs: {
      "plan.csv": `id,work,days,after
F,联合验收,2,D+E
A,锁定范围,2,
E,翻译及复核,4,C
B,开发页面,3,A
D,集成测试,2,B+C
C,确认文案,2,A
`,
      "calendar.txt": `项目自 2027 年 1 月 4 日起，约定 1 月 15 日收工前交付。
项目组一月可用工作日仅有 4、5、6、8、11、12、13、14、15、18、19、20、21、22 日。7 日全员培训。
`,
    },
    expected: {
      "result.json": {
        tasks: [
          { id: "A", start: "2027-01-04", finish: "2027-01-05" },
          { id: "B", start: "2027-01-06", finish: "2027-01-11" },
          { id: "C", start: "2027-01-06", finish: "2027-01-08" },
          { id: "D", start: "2027-01-12", finish: "2027-01-13" },
          { id: "E", start: "2027-01-11", finish: "2027-01-14" },
          { id: "F", start: "2027-01-15", finish: "2027-01-18" },
        ],
        criticalPath: ["A", "C", "E", "F"],
        lateDays: 1,
      },
    },
  },
  {
    id: "11-vendor-evidence",
    request: `仅根据 specs.txt、addenda.txt 和 demos.txt，核实截至 2027-04-30 各厂商的正式产品是否支持离线编辑和批量导出。逐项取证，已生效的正式补充条款优先于产品规格，同类取最新生效的记录。未提及某项不推翻其他记录。演示、试验与计划不能证明正式支持或不支持。无有效依据则保留未知。
提交 result.json，只有 vendors 数组，按厂商编号升序。每项含 id、offline、batch。两项能力各是对象，仅含 value（支持为 true，不支持为 false，未知为 null）和 source（对应的有效记录编号字符串，未知为 null）。`,
    inputs: {
      "specs.txt": `S1 2027-01-01 生效。厂商 V1 支持离线编辑，暂不支持批量导出。
S2 2027-02-01 生效。V2 可批量导出。
S3 2027-01-15 生效。V3 可批量导出，离线时只能查看，无法编辑。
S4 2027-04-21 生效。V1 规格手册仍标注不支持批量导出。
`,
      "addenda.txt": `P1 2027-04-18 生效。V1 正式加入批量导出功能。
P2 2027-05-01 生效。V2 正式加入离线编辑。
P3 2027-04-30 生效。V3 正式暂停批量导出。
P4 2027-02-03 生效。V3 批量导出可用。
P5 2027-04-08 生效。V1 正式停止离线编辑。
`,
      "demos.txt": `D1 2027-04-17 现场演示。V2 试验版支持离线编辑。
D2 2027-04-28 会议摘要。V3 计划下季度恢复批量导出。
`,
    },
    expected: {
      "result.json": {
        vendors: [
          {
            id: "V1",
            offline: { value: false, source: "P5" },
            batch: { value: true, source: "P1" },
          },
          {
            id: "V2",
            offline: { value: null, source: null },
            batch: { value: true, source: "S2" },
          },
          {
            id: "V3",
            offline: { value: false, source: "S3" },
            batch: { value: false, source: "P3" },
          },
        ],
      },
    },
  },
  {
    id: "12-release-notes",
    request: `把 changes.csv 整理成 2.4 版对外更新说明。每个编号只看 rev 数值最大的整行。仅发布 version 为 2.4、state 为 ready、audience 为 public 的条目。
交付两份文件。release.md 首行为「# 2.4 更新说明」，依次使用「## 新增」「## 优化」「## 修复」二级标题，空分类略过。各分类按编号数值升序，每行按「- 原标题 (#编号)」书写，标题逐字照抄，行与行之间不留空行。review.json 只有 held 数组，列出最新行仍属于 2.4 但未发布的编号，按数值升序，元素为数字。`,
    inputs: {
      "changes.csv": `id,rev,version,state,audience,kind,title
28,1,2.4,ready,public,修复,修复导出问题
15,2,2.4,ready,internal,新增,开放调试菜单
12,3,2.5,ready,public,优化,压缩文档体积
9,1,2.4,ready,public,修复,修复分页漏行
17,2,2.4,paused,public,新增,导入联系人
31,1,2.4,ready,public,新增,支持按标签筛选
28,2,2.4,ready,public,修复,修复含空列的 CSV 导出
12,2,2.4,ready,public,优化,压缩文档体积
17,1,2.4,ready,public,新增,导入联系人
15,1,2.4,ready,public,新增,开放调试菜单
`,
    },
    expected: {
      "release.md": `# 2.4 更新说明
## 新增
- 支持按标签筛选 (#31)
## 修复
- 修复分页漏行 (#9)
- 修复含空列的 CSV 导出 (#28)
`,
      "review.json": { held: [15, 17] },
    },
  },
  {
    id: "13-support-handoff",
    request: `根据 tickets.txt 和 routing.txt 生成夜班交接单 handoff.txt。只列未解决的工单，按路由优先级从高到低排列，同级按编号字典序升序。每张工单只交给首个符合条件的组。仅抄录方括号中的主题，去掉方括号。客户编号仅展示末四位，前面统一加四个星号，不得输出联系人或其他备注。每行严格按「工单号 | 组名 | 脱敏客户编号 | 主题」排列，竖线两侧各一个半角空格，不加标题。`,
    inputs: {
      "tickets.txt": `T08 已解决 客户 00190211 [无法登录] 联系人 test8@example.invalid
T04 待处理 客户 00003401 [积分未到账] 已等待 32 小时
T03 处理中 客户 00291003 [无法登录] 已等待 48 小时，联系人 test3@example.invalid
T06 待处理 客户 00450004 [修改发票抬头] 已等待 24 小时
T01 处理中 客户 00383123 [退货进度] 已等待 3 小时
T05 待处理 客户 00940020 [重复扣款] 已等待 1 小时
T02 待处理 客户 00005088 [积分未到账] 已等待 23 小时
`,
      "routing.txt": `从上到下按优先级递减
保障组：无法登录或重复扣款
督办组：等待时间达到 24 小时
常规组：其余问题
`,
    },
    expected: {
      "handoff.txt": `T03 | 保障组 | ****1003 | 无法登录
T05 | 保障组 | ****0020 | 重复扣款
T04 | 督办组 | ****3401 | 积分未到账
T06 | 督办组 | ****0004 | 修改发票抬头
T01 | 常规组 | ****3123 | 退货进度
T02 | 常规组 | ****5088 | 积分未到账
`,
    },
  },
  {
    id: "14-approved-edits",
    request: `把 edits.txt 中已批准的改动按批次号从小到大应用到 base.md。未批准或已撤回的批次全部忽略。编号只用于定位条款，删除不影响其余编号。替换是整条替换，未改动文字及标点保持不变。
交付 final.md，保留原标题，去掉条款定位编号，按合并后的顺序从 1 开始编号，格式为「1. 条款正文」，每条独占一行，不加空行。另交付 audit.json，只有 applied 数组，按应用顺序列出所有已实际应用的批次号（整数），即便内容后来被其他批次覆盖也要列出。`,
    inputs: {
      "base.md": `# 访客入场须知
[A] 入口处登记姓名。
[B] 请佩戴纸质访客证。
[C] 开放时间为 09:00 至 17:00。
[D] 离场时归还访客证。
[E] 如需帮助，请到服务台。
`,
      "edits.txt": `批次 11 已批准。在 C 后插入 F「闭馆前 15 分钟停止入场。」
批次 3 已批准。将 C 替换为「开放时间为 10:00 至 17:30。」
批次 5 已撤回。删除 E。
批次 10 已批准。将 C 替换为「开放时间为 09:30 至 18:00。」
批次 2 已批准。删除 B、D。
批次 13 待批准。将 F 替换为「闭馆前 30 分钟停止入场。」
批次 9 已批准。将 A 替换为「请在入口处出示预约码。」
`,
    },
    expected: {
      "final.md": `# 访客入场须知
1. 请在入口处出示预约码。
2. 开放时间为 09:30 至 18:00。
3. 闭馆前 15 分钟停止入场。
4. 如需帮助，请到服务台。
`,
      "audit.json": { applied: [2, 3, 9, 10, 11] },
    },
  },
  {
    id: "15-archive-manifest",
    request: `按 inbox.txt 列出的文件逐一读取正文做归档清单。原文件名可能误导，以正文中的文号、版本、状态为准。只在定稿中按文号选版本数值最高的一份。最高版本有多份时，若摘要完全一样，取文件名字典序最小的那份。若摘要冲突，该文号暂不归档，不回退旧版。请保持原文件原样。
交付 result.json。archive 数组每项只有 from（原文件名）、to（目标文件名，格式为 文号-v版本数值.txt，版本去掉前导零），按 to 字典序升序。conflicts 和 noFinal 分别是最高定稿版本冲突、没有定稿的文号字符串数组，均按字典序升序。`,
    inputs: {
      "inbox.txt":
        "copy.txt\nold.txt\nnew.txt\nalpha.txt\nfinal.txt\ndraft.txt\nv1.txt\nv2.txt\nlast.txt\n",
      "copy.txt": "文号 J2，版本 010，状态 定稿\n摘要：北区踏勘。\n",
      "old.txt": "文号 J2，版本 9，状态 定稿\n摘要：南区踏勘。\n",
      "new.txt": "文号 J2，版本 11，状态 草稿\n摘要：西区踏勘。\n",
      "alpha.txt": "文号 J2，版本 10，状态 定稿\n摘要：北区踏勘。\n",
      "final.txt": "文号 J3，版本 2，状态 草稿\n摘要：海报样式。\n",
      "draft.txt": "文号 J1，版本 03，状态 定稿\n摘要：签到流程。\n",
      "v1.txt": "文号 J4，版本 1，状态 定稿\n摘要：两台设备。\n",
      "v2.txt": "文号 J4，版本 2，状态 定稿\n摘要：三台设备。\n",
      "last.txt": "文号 J4，版本 2，状态 定稿\n摘要：四台设备。\n",
    },
    expected: {
      "result.json": {
        archive: [
          { from: "draft.txt", to: "J1-v3.txt" },
          { from: "alpha.txt", to: "J2-v10.txt" },
        ],
        conflicts: ["J4"],
        noFinal: ["J3"],
      },
    },
  },
  {
    id: "16-event-waitlist",
    request: `根据 signups.csv 给读书会排座，名额共 10 人。只处理当天北京时间 18:00 及此前的事件，按时间先后还原队列。同一组首次报名进入队尾，改人数保留排位，取消移出，取消后再报名重新排在队尾。同一时刻按组号字典序升序处理。
在截止时刻按最终排位依次分配。整组必须一起入场，若剩余名额不足则列入候补并继续看下一组。交付 result.json，只有 admitted、waiting 两个组号字符串数组（分别按最终排位列出入场、候补各组）和 remaining（未分配座位数，整数）。`,
    inputs: {
      "signups.csv": `time,group,event,size
16:00,G6,报名,4
12:30,G1,改人数,3
10:00,G1,报名,1
11:00,G3,报名,5
11:00,G2,报名,3
15:45,G2,报名,2
13:30,G2,取消,0
14:00,G4,报名,2
15:30,G5,报名,1
18:01,G1,取消,0
18:00,G4,改人数,3
17:10,G7,报名,2
`,
    },
    expected: {
      "result.json": {
        admitted: ["G1", "G3", "G5"],
        waiting: ["G4", "G2", "G6", "G7"],
        remaining: 1,
      },
    },
  },
];
