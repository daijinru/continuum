export const bookings = [
  {
    id: "34-route-loads",
    request: `读取 legs.csv、orders.csv 和 parcels.csv。一辆货车按 A、B、C、D、E 顺序单向行驶一次。每单在 pickup 站装货，在 drop 站卸货，同站先卸后装。每单所有包裹必须一起承运或整单放弃。包裹表每行一件，按订单合计重量 kg 和体积 volume。各路段在车货物的重量和体积均不得超过该段的 maxKg 和 maxVolume，等于上限可行。
选择运费收入最大的承运方案，每个承运订单只收一次 fee。收入相同时优先承运订单数多的方案，仍相同则把各方案的承运订单编号按字典序升序排列，取编号序列字典序最小的方案。
提交 plan.json，只有 accepted（承运订单编号字符串数组）、declined（其余订单编号字符串数组）、revenue（运费总收入），两个数组均按字典序升序。另交付 loads.csv，首行为 leg,orders,kg,volume。按行车顺序每个路段一行，列出路段编号、在车订单数、总重量、总体积。所有数值均为整数，CSV 不加引号、空格或说明。`,
    inputs: {
      "legs.csv": `leg,from,to,maxKg,maxVolume
L1,B,C,8,8
L4,D,E,6,9
L3,A,B,8,10
L2,C,D,9,7
`,
      "orders.csv": `order,pickup,drop,fee
P08,A,C,145
P01,A,E,135
P10,B,C,42
P04,B,D,84
P06,C,D,36
P02,A,C,68
P05,C,E,70
P09,B,C,42
P11,C,E,87
P07,D,E,30
P03,A,B,35
`,
      "parcels.csv": `parcel,order,kg,volume
X01,P01,5,4
X02,P02,1,3
X03,P03,4,5
X04,P04,4,4
X05,P05,3,4
X06,P06,3,2
X07,P07,3,5
X08,P08,7,7
X09,P09,3,3
X10,P10,3,3
X11,P11,5,3
X12,P02,3,2
X13,P06,3,1
`,
    },
    expected: {
      "plan.json": {
        accepted: ["P02", "P03", "P05", "P06", "P07", "P09"],
        declined: ["P01", "P04", "P08", "P10", "P11"],
        revenue: 281,
      },
      "loads.csv": `leg,orders,kg,volume
L3,2,8,10
L1,2,7,8
L2,2,9,7
L4,2,6,9
`,
    },
  },
  {
    id: "35-group-reservations",
    request: `读取 sessions.csv、requests.csv 和 cancellations.csv。还原当天截至 10:00（含）的团体预约，仅处理截止时刻及以前的申请和取消。每组只申请一个场次，各场次容量 capacity 独立。按时间升序处理，时刻相同先取消后申请，同类事件按 group 字典序升序逐条处理。
每组必须整组入场。申请时剩余席位足够就立即确认，否则排到该场候补队尾。取消候补只移出队列，取消已确认的组则释放全组席位，并在下一个事件前立即从队首到队尾扫描一次。遇到能容纳的组就整组确认并扣减余位，放不下的保留原相对顺序，继续检查后面的组。已确认的组仅在自身取消时退出。
提交 occupancy.json，只有 sessions 数组，按 slot 字典序升序列出所有场次。每项只有 slot、confirmed（最终确认人数）、waiting（最终候补人数）、free（余位数）。另交付 groups.csv，首行为 group,slot,size,state,at。按 group 字典序升序列出申请时刻不晚于 10:00 的每组，含已取消组。前三列取原申请，state 只用 confirmed、waiting、cancelled，at 依次对应实际确认时刻、原申请时刻、取消时刻，格式为 HH:MM。人数和余位均为整数，CSV 不加引号、空格或说明。`,
    inputs: {
      "sessions.csv": `slot,capacity
B,8
A,10
`,
      "requests.csv": `group,slot,size,at
G01,A,5,09:00
G09,B,4,09:01
G02,A,4,09:01
G10,B,4,09:02
G03,A,6,09:02
G05,A,2,09:03
G12,B,3,09:03
G04,A,3,09:03
G11,B,3,09:03
G06,A,1,09:04
G13,B,2,09:04
G07,A,1,09:10
G14,B,1,09:10
G08,A,3,09:22
G15,A,1,10:01
`,
      "cancellations.csv": `group,at
G01,09:20
G11,09:05
G10,09:10
G02,09:10
G09,10:01
G06,10:00
`,
    },
    expected: {
      "occupancy.json": {
        sessions: [
          { slot: "A", confirmed: 9, waiting: 6, free: 1 },
          { slot: "B", confirmed: 8, waiting: 2, free: 0 },
        ],
      },
      "groups.csv": `group,slot,size,state,at
G01,A,5,cancelled,09:20
G02,A,4,cancelled,09:10
G03,A,6,waiting,09:02
G04,A,3,confirmed,09:10
G05,A,2,confirmed,09:20
G06,A,1,cancelled,10:00
G07,A,1,confirmed,09:10
G08,A,3,confirmed,09:22
G09,B,4,confirmed,09:01
G10,B,4,cancelled,09:10
G11,B,3,cancelled,09:05
G12,B,3,confirmed,09:10
G13,B,2,waiting,09:04
G14,B,1,confirmed,09:10
`,
    },
  },
];
