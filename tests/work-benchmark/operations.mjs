export const operations = [
  {
    id: "01-shipment-status",
    request: `请根据 scans.csv 制作物流晚报。按运单号 waybill 分组，仅看各单时间戳最大的记录（均为北京时间，文件未排序）。同单同一时刻相同状态的重复扫描只算一次。最新时刻出现多种不同状态的单列入冲突，其他单按最新状态统计。早先的冲突若已有后续扫描则忽略。
提交 result.json，包含 total（不同运单总数）、delivered（已签收单数）、moving（运输中单数）、returned（已退回单数）、conflicts（冲突运单号字符串数组，按字典序升序）。`,
    inputs: {
      "scans.csv": `waybill,time,status
P15,2027-03-01 10:00,已签收
P12,2027-03-01 08:10,运输中
P17,2027-03-01 09:00,已退回
P13,2027-03-01 09:00,已签收
P16,2027-03-01 08:20,运输中
P15,2027-03-01 10:00,已退回
P12,2027-03-01 08:10,已签收
P11,2027-03-01 10:20,已签收
P16,2027-03-01 08:20,运输中
P13,2027-03-01 09:00,已签收
P14,2027-03-01 11:30,运输中
P17,2027-03-01 09:00,已签收
P12,2027-03-01 11:35,已退回
P11,2027-02-28 23:50,运输中
P14,2027-03-01 11:30,已签收
`,
    },
    expected: {
      "result.json": {
        total: 7,
        delivered: 2,
        moving: 1,
        returned: 1,
        conflicts: ["P14", "P15", "P17"],
      },
    },
  },
  {
    id: "02-payment-reconciliation",
    request: `核对 invoices.csv 和 ledger.csv，金额均为整数分。只计算状态为成功的流水，按流水号 tx 去重（重复行完全一致）。收款增加实收，退款减少实收。按发票号汇总，差额 delta = 净实收 - 应收。无流水时实收为零，无发票时应收为零。只列差额不为零的项目。
提交 result.json，包含 differences（对象数组，每项只有 invoice 字符串和 delta 整数，按差额绝对值降序，同值按发票号字典序升序）、shortfall（所有负差额的绝对值之和）、excess（所有正差额之和）。`,
    inputs: {
      "invoices.csv": `invoice,due
F09,1700
F01,9000
F02,4900
F04,2500
F03,2500
F05,1200
`,
      "ledger.csv": `tx,invoice,type,amount,status
T01,F01,收款,6400,成功
T02,F01,收款,2600,成功
T03,F01,退款,300,失败
T04,F02,收款,5000,成功
T05,F02,退款,400,成功
T04,F02,收款,5000,成功
T06,F03,收款,2200,成功
T07,F07,收款,1700,成功
T08,F04,收款,3000,成功
T09,F09,收款,1700,处理中
T10,F05,收款,1200,成功
T11,F05,退款,1200,成功
T11,F05,退款,1200,成功
`,
    },
    expected: {
      "result.json": {
        differences: [
          { invoice: "F07", delta: 1700 },
          { invoice: "F09", delta: -1700 },
          { invoice: "F05", delta: -1200 },
          { invoice: "F04", delta: 500 },
          { invoice: "F02", delta: -300 },
          { invoice: "F03", delta: -300 },
        ],
        shortfall: 3500,
        excess: 2200,
      },
    },
  },
  {
    id: "03-room-conflicts",
    request: `请检查 bookings.csv 的会议室冲突。仅处理 confirmed，开始与结束时间均已给出 UTC 偏移。仅比较同一 room 的不同会议，以实际时刻计算重叠的整分钟数，首尾相接不算。多场同时进行时，列出所有冲突对，每对仅一行。
提交 result.csv，首行严格为 room,first,second,minutes。first 和 second 是按字典序从小到大排列的两个会议编号。数据行按 room、first、second 依次按字典序升序，不加引号、空格或说明。`,
    inputs: {
      "bookings.csv": `id,room,start,end,state
M05,R2,2027-05-06T23:55:00-04:00,2027-05-07T00:45:00-04:00,confirmed
M03,R1,2027-05-07T13:00:00+09:00,2027-05-07T13:50:00+09:00,confirmed
M08,R1,2027-05-07T04:45:00Z,2027-05-07T05:30:00Z,confirmed
M06,R1,2027-05-07T04:05:00Z,2027-05-07T04:55:00Z,cancelled
M04,R2,2027-05-07T12:30:00+08:00,2027-05-07T13:00:00+08:00,confirmed
M01,R1,2027-05-07T09:30:00+05:30,2027-05-07T10:15:00+05:30,confirmed
M02,R1,2027-05-07T12:35:00+08:00,2027-05-07T12:48:00+08:00,confirmed
`,
    },
    expected: {
      "result.csv": `room,first,second,minutes
R1,M01,M02,10
R1,M01,M03,45
R1,M02,M03,13
R1,M02,M08,3
R1,M03,M08,5
R2,M04,M05,15
`,
    },
  },
  {
    id: "04-replenishment",
    request: `读取 stock.csv 和 inbound.csv，制定截至 2027-06-08 当天结束的补货单。预计结余 = 在手量 on_hand - 已预留量 reserved - 额外需求 demand + 在途可用量。在途只计 confirmed 且 eta 不晚于截止日的批次，同 SKU 多批累加。预计结余可以为负。补足安全库存 safety，只能按每箱 pack 件采购，买够即可。
提交 result.json，包含 lines（只列需要采购的 SKU，按 sku 字典序升序，每项只有 sku、balance 即补货前预计结余、boxes 即采购箱数、units 即采购件数）、totalUnits（合计采购件数）。数量均为整数。`,
    inputs: {
      "stock.csv": `sku,on_hand,reserved,demand,safety,pack
W3,7,5,17,5,6
W1,20,4,18,8,5
W4,35,12,18,5,8
W2,8,5,16,6,4
W5,3,0,2,2,12
`,
      "inbound.csv": `sku,eta,qty,state
W3,2027-06-09,40,confirmed
W1,2027-06-08,5,confirmed
W3,2027-06-07,8,confirmed
W2,2027-06-04,6,confirmed
W3,2027-06-01,10,cancelled
W2,2027-06-08,4,confirmed
W5,2027-06-08,5,pending
`,
    },
    expected: {
      "result.json": {
        lines: [
          { sku: "W1", balance: 3, boxes: 1, units: 5 },
          { sku: "W2", balance: -3, boxes: 3, units: 12 },
          { sku: "W3", balance: -7, boxes: 2, units: 12 },
          { sku: "W5", balance: 1, boxes: 1, units: 12 },
        ],
        totalUnits: 41,
      },
    },
  },
  {
    id: "05-campaign-funnel",
    request: `请用 events.csv 做首访归因，时间均为 UTC，记录未排序。每位用户只归入最早 visit 所在的 channel，同一用户重复访问不重置窗口。以该次首访为起点，按用户统计严格按时间先后发生的 visit → signup → pay 漏斗。signup 和 pay 都必须在首访后 24 小时内（含第 24 小时整）。同一时刻的事件不算先后。只要存在一条符合条件的链就计入该层一次。没有 visit 的用户忽略。
提交 result.json，包含 channels 数组，按 channel 字典序升序列出有首访用户的渠道，每项只有 channel、visitors（首访人数）、signups（有效注册人数）、payers（有效付款人数），人数均为整数。`,
    inputs: {
      "events.csv": `user,at,event,channel
U2,2027-04-02T12:00Z,pay,
U4,2027-04-01T09:00Z,visit,web
U1,2027-04-01T08:00Z,visit,ad
U1,2027-04-01T08:10Z,visit,web
U3,2027-04-01T11:00Z,visit,web
U5,2027-04-01T09:00Z,signup,
U6,2027-04-01T08:00Z,visit,ad
U4,2027-04-02T08:50Z,visit,ad
U1,2027-04-01T09:00Z,pay,
U1,2027-04-01T09:30Z,signup,
U3,2027-04-01T11:00Z,signup,
U4,2027-04-02T09:01Z,signup,
U6,2027-04-01T09:00Z,signup,
U7,2027-04-03T10:00Z,visit,web
U2,2027-04-01T12:00Z,visit,ad
U3,2027-04-01T11:01Z,pay,
U7,2027-04-03T11:00Z,signup,
U7,2027-04-03T11:00Z,pay,
U1,2027-04-01T10:00Z,pay,
U1,2027-04-01T10:30Z,pay,
U2,2027-04-01T23:00Z,signup,
U4,2027-04-02T09:02Z,pay,
U6,2027-04-02T08:01Z,pay,
U5,2027-04-01T10:00Z,pay,
`,
    },
    expected: {
      "result.json": {
        channels: [
          { channel: "ad", visitors: 3, signups: 3, payers: 2 },
          { channel: "web", visitors: 3, signups: 1, payers: 0 },
        ],
      },
    },
  },
  {
    id: "06-support-deadlines",
    request: `根据 tickets.csv 和 hours.csv 检查客服首次响应是否超时。所有时间均为北京时间，hours.csv 列出本次全部营业时段，除此之外均暂停计时。计时区间为工单收到时刻 received 至首次回复 replied，未回复的统一算到 2027-07-05 14:10。只累计该区间与营业时段重叠的整分钟。P1 的时限为 30 分钟，P2 为 120 分钟，恰好达到时限不算超时。
提交 result.json，包含 breaches（仅列超时工单，每项只有 id 字符串、minutes 即计入的总分钟数、over 即超出分钟数，按 over 降序后按 id 字典序升序排列）、pending（所有未回复工单的编号数组，按字典序升序）。`,
    inputs: {
      "hours.csv": `date,start,end
2027-07-02,09:00,12:00
2027-07-02,13:00,17:30
2027-07-05,09:00,12:00
2027-07-05,13:00,17:30
`,
      "tickets.csv": `id,priority,received,replied
T6,P1,2027-07-05 13:45,
T1,P1,2027-07-02 11:45,2027-07-02 13:15
T5,P2,2027-07-05 11:00,
T2,P2,2027-07-02 17:10,2027-07-05 10:55
T4,P1,2027-07-04 11:20,2027-07-05 09:40
T3,P1,2027-07-02 17:05,2027-07-05 09:25
T7,P2,2027-07-05 08:35,2027-07-05 11:00
`,
    },
    expected: {
      "result.json": {
        breaches: [
          { id: "T3", minutes: 50, over: 20 },
          { id: "T2", minutes: 135, over: 15 },
          { id: "T4", minutes: 40, over: 10 },
          { id: "T5", minutes: 130, over: 10 },
        ],
        pending: ["T5", "T6"],
      },
    },
  },
  {
    id: "07-procurement-basket",
    request: `请用 order.csv 的需求数量、quotes.csv 的单价和 freight.csv 的运费规则找出含运费总额最低的采购方案。金额均为整数分。每种 SKU 的全部需求必须交给同一家供应商，不可拆单或多买，不同 SKU 可以分给不同供应商。每家供应商合并计费，商品小计达到 free_from 免运费，否则收一次 fee。未选中的供应商不收费。总价相同时选按 SKU 升序排列后供应商编号序列字典序最小的方案。
提交 result.json，包含 allocations（按 sku 字典序升序的数组，每项只有 sku 和 vendor 两个字符串）、goods（商品总额）、freight（运费总额）、total（合计）。`,
    inputs: {
      "order.csv": `sku,qty
K3,6
K1,3
K4,2
K2,2
`,
      "quotes.csv": `sku,A,B,C
K1,500,600,480
K2,1200,1070,1320
K3,190,200,180
K4,530,550,800
`,
      "freight.csv": `vendor,free_from,fee
A,3000,460
B,2800,500
C,2600,320
`,
    },
    expected: {
      "result.json": {
        allocations: [
          { sku: "K1", vendor: "C" },
          { sku: "K2", vendor: "B" },
          { sku: "K3", vendor: "C" },
          { sku: "K4", vendor: "B" },
        ],
        goods: 5760,
        freight: 320,
        total: 6080,
      },
    },
  },
  {
    id: "08-technician-dispatch",
    request: `请把 jobs.csv 的维修工单分配给 staff.csv 的技师，均在同一天同一地点。所有工单已知，依次按 priority 数字升序、最早开工时间 ready 升序、编号 id 字典序升序处理。技师必须拥有工单要求的技能（skills 用 | 分隔）。每位技师只在自己的 start 至 end 班次内连续工作，不允许加班，恰好在下班时完成可以。每位候选人的开工时间取 ready、班次开始、该技师上一项完工三者中最晚的一个。只能依次往后排，不回填空档。选能完整做完且开工最早的技师，同一时刻优先技师编号字典序较小者。无合格人选的工单跳过，不占用工时。
提交 result.json，包含 assignments（按上述工单处理顺序列出派单，每项只有 id、staff、start、end，均为字符串，时间用两位小时和两位分钟的 HH:MM）、unassigned（未分配工单编号数组，按字典序升序）。`,
    inputs: {
      "staff.csv": `staff,start,end,skills
B,09:00,12:00,power|network
A,09:00,11:30,power
C,09:15,12:30,network|alarm
`,
      "jobs.csv": `id,priority,ready,skill,minutes
J8,3,09:00,alarm,40
J4,2,09:00,network,60
J3,1,09:30,network,45
J1,1,09:00,power,75
J7,2,10:30,power,90
J6,2,10:00,power,75
J5,2,09:00,alarm,100
J2,1,09:00,power,45
J9,3,10:00,alarm,35
`,
    },
    expected: {
      "result.json": {
        assignments: [
          { id: "J1", staff: "A", start: "09:00", end: "10:15" },
          { id: "J2", staff: "B", start: "09:00", end: "09:45" },
          { id: "J3", staff: "C", start: "09:30", end: "10:15" },
          { id: "J4", staff: "B", start: "09:45", end: "10:45" },
          { id: "J5", staff: "C", start: "10:15", end: "11:55" },
          { id: "J6", staff: "A", start: "10:15", end: "11:30" },
          { id: "J9", staff: "C", start: "11:55", end: "12:30" },
        ],
        unassigned: ["J7", "J8"],
      },
    },
  },
];
