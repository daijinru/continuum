export const planning = [
  {
    id: "31-cold-storage",
    request: `读取 lots.csv、holds.csv 和 orders.csv。为冷库生成 2028-02-28 的备货计划。只看该日 12:00 及之前的冻结变动，每个批次按最大序号 seq 取最后一条。hold 冻结整个批次，release 解除冻结，无变动视作未冻结。
按 priority 数字升序，同级按 order 字典序升序处理订单。只取同品种、未冻结且到期日 expiry 不早于发货日加 days 个自然日的库存，发货日为 2028-02-28。可拆批、可部分满足。先取最早到期的合格批次，同日按 lot 字典序升序，取走的数量不再可用。
提交 picks.json，只有 orders 数组，按处理顺序列出全部订单。每项只有 order、picks（按实际取货顺序列出取货量大于零的明细，每项只有 lot 和整数 qty）、short（未满足的整数数量）。另交付 stock.csv，首行为 lot,left，按 lot 字典序升序逐行列出全部批次的剩余实物数量，保留冻结、过期和零库存批次。`,
    inputs: {
      "lots.csv": `lot,sku,expiry,qty
L4,tea,2028-03-03,7
L3,tea,2028-02-29,4
L1,tea,2028-02-27,10
L5,tea,2028-03-01,5
L2,tea,2028-02-29,3
L7,milk,2028-03-02,1
L6,milk,2028-02-28,6
`,
      "holds.csv": `lot,seq,at,action
L4,5,12:00,hold
L2,3,10:25,release
L4,4,11:00,release
L2,1,09:00,hold
L7,2,09:10,hold
L5,6,12:01,hold
`,
      "orders.csv": `order,priority,sku,days,qty
O2,1,tea,2,6
O4,2,milk,1,3
O1,1,tea,1,5
O3,2,tea,0,4
O5,2,milk,0,2
`,
    },
    expected: {
      "picks.json": {
        orders: [
          {
            order: "O1",
            picks: [
              { lot: "L2", qty: 3 },
              { lot: "L3", qty: 2 },
            ],
            short: 0,
          },
          { order: "O2", picks: [{ lot: "L5", qty: 5 }], short: 1 },
          { order: "O3", picks: [{ lot: "L3", qty: 2 }], short: 2 },
          { order: "O4", picks: [], short: 3 },
          { order: "O5", picks: [{ lot: "L6", qty: 2 }], short: 0 },
        ],
      },
      "stock.csv": `lot,left
L1,10
L2,0
L3,0
L4,7
L5,0
L6,4
L7,1
`,
    },
  },
  {
    id: "32-workshop-rooms",
    request: `读取 rooms.csv、blocks.csv 和 classes.csv。为同一天的课程按 seq 数字升序依次选一间教室，不能挪动已排课程。人数不超过容量 capacity 且设备表 tools（竖线分隔）含所需 tool 才符合条件。上课时段 start 至 end 固定，结束后立即清场，耗时为该教室的 clean 分钟。
上课及清场都必须在开放时间 open 至 close 以内，不得与停用时段或其他课程及清场重叠，恰好衔接可以，停用后无需清场。选合格教室中容量最小的一间，容量相同按 room 字典序升序取第一间。没有合格房间的课程不占时段。
提交 classes.json，只有 classes 数组，按处理顺序列全课程，每项只有 id、room、free（清场完毕的 HH:MM 时间），排不下时后两项为 null。另交付 schedule.csv，首行为 room,start,end,free,id，只列已排课程，按 room 字典序升序、同房间上课时间升序。时间均用两位小时和两位分钟。`,
    inputs: {
      "rooms.csv": `room,capacity,tools,open,close,clean
R3,16,screen|audio,09:00,12:00,15
R1,12,screen,09:00,12:00,10
R2,16,screen|audio,09:15,12:00,5
`,
      "blocks.csv": `room,start,end
R1,10:00,10:15
R3,10:30,11:00
`,
      "classes.csv": `seq,id,people,tool,start,end
4,T4,10,screen,10:15,10:50
2,T2,12,screen,09:00,09:55
5,T5,16,audio,11:00,11:50
7,T7,8,screen,11:00,11:50
1,T1,14,audio,10:00,11:00
6,T6,14,audio,09:15,09:55
3,T3,10,screen,09:10,09:50
8,T8,8,screen,10:50,11:05
9,T9,16,audio,11:05,11:25
`,
    },
    expected: {
      "classes.json": {
        classes: [
          { id: "T1", room: "R2", free: "11:05" },
          { id: "T2", room: "R3", free: "10:10" },
          { id: "T3", room: "R1", free: "10:00" },
          { id: "T4", room: "R1", free: "11:00" },
          { id: "T5", room: null, free: null },
          { id: "T6", room: "R2", free: "10:00" },
          { id: "T7", room: "R1", free: "12:00" },
          { id: "T8", room: null, free: null },
          { id: "T9", room: "R2", free: "11:30" },
        ],
      },
      "schedule.csv": `room,start,end,free,id
R1,09:10,09:50,10:00,T3
R1,10:15,10:50,11:00,T4
R1,11:00,11:50,12:00,T7
R2,09:15,09:55,10:00,T6
R2,10:00,11:00,11:05,T1
R2,11:05,11:25,11:30,T9
R3,09:00,09:55,10:10,T2
`,
    },
  },
  {
    id: "33-studio-dependencies",
    request: `读取 steps.csv、links.csv 和 closures.csv。为同一天 08:00 至 12:00 的单台录音设备安排制作步骤。按 seq 数字升序处理，前置步骤 before 一定比对应后续步骤 after 先处理。所有前置均须成功，且从各自结束到后续开始至少间隔对应的 lag 分钟。若任一前置未排入，该步记为 blocked。
其余步骤在不早于 ready 的条件下取最早可行的开始时间，须连续占用 minutes 分钟且不晚于 due 结束。可填补之前空档，但不能挪动已排步骤，不得与其他步骤或停用时段重叠，恰好衔接可以。没有合适时段记为 late。未排步骤不占用设备。
提交 plan.json，只有 steps 数组，按处理顺序列出全部步骤。每项只有 id、status（成功写 ok，失败写 blocked 或 late）、start、end（失败时起止均为 null）。另交付 timeline.csv，首行为 start,end,id，只列成功步骤，按开始时间升序。时间均为两位小时和两位分钟的 HH:MM。`,
    inputs: {
      "steps.csv": `seq,id,ready,due,minutes
3,C,08:15,10:00,40
5,E,08:00,12:00,20
1,A,08:10,09:00,30
6,F,08:00,10:20,30
2,B,08:00,09:30,10
4,D,08:00,11:10,40
8,H,08:00,12:00,30
7,G,09:00,11:30,25
`,
      "links.csv": `before,after,lag
A,C,15
C,D,0
B,C,60
D,E,5
C,F,0
A,G,135
G,H,5
`,
      "closures.csv": `start,end
10:20,10:40
08:40,09:10
11:40,12:00
`,
    },
    expected: {
      "plan.json": {
        steps: [
          { id: "A", status: "ok", start: "08:10", end: "08:40" },
          { id: "B", status: "ok", start: "08:00", end: "08:10" },
          { id: "C", status: "ok", start: "09:10", end: "09:50" },
          { id: "D", status: "late", start: null, end: null },
          { id: "E", status: "blocked", start: null, end: null },
          { id: "F", status: "ok", start: "09:50", end: "10:20" },
          { id: "G", status: "ok", start: "10:55", end: "11:20" },
          { id: "H", status: "late", start: null, end: null },
        ],
      },
      "timeline.csv": `start,end,id
08:00,08:10,B
08:10,08:40,A
09:10,09:50,C
09:50,10:20,F
10:55,11:20,G
`,
    },
  },
];
