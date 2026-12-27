export const publications = [
  {
    id: "29-customer-bulletin",
    request: `读取 topics.csv、drafts.csv 和 reviews.csv，编制 6 月 12 日 18:00 的客服公告。日期均在同一年，时间均为本地时间。每份稿件仅看截至该时刻的最后一次审核，只有 approved 可用，withdrawn、pending 和无审核均排除。稿件还须已发布（issued 不晚于截止时刻）且未过期（expires 当天仍有效）。
各主题只取可用稿件中 issued 最新的一批。body 中全角竖线左侧是对外文字，右侧是内部备注，两份成果均不含备注。同一时刻若对外文字相同则采用该文字，若不同则保留未知，不回退旧稿。无可用稿也保留未知。
提交 evidence.json，只有 topics 数组，按 topic 字典序升序列全主题。每项只有 topic、text（对外文字，未知填 null）、sources（入选的最新一批稿件编号 draft 字符串数组，含冲突双方，按字典序升序，无可用稿填空数组）。另交付 bulletin.txt，首行为「服务变更公告」。其后按 rank 数值升序每个主题一行，格式为「标题｜对外文字」，标题取 title，未知写「待确认」。不展示编号，不加空格、空行或其他内容。`,
    inputs: {
      "topics.csv": `topic,title,rank
K3,现场取号,2
K1,预约改期,4
K5,失物领取,3
K4,寄存服务,5
K2,自助打印,1
`,
      "drafts.csv": `draft,topic,issued,expires,body
N13,K1,06-12 13:00,06-16,当日可改期｜工单-X77
N11,K1,06-11 09:00,06-12,改期请提前一天申请｜工单-X54
N12,K1,06-12 12:00,06-14,暂停改期｜工单-X68
N23,K2,06-12 15:00,06-16,东厅开放打印｜值班组-D2
N21,K2,06-11 11:00,06-16,全天暂停打印｜值班组-D1
N22,K2,06-12 15:00,06-16,西厅开放打印｜值班组-D3
N32,K3,06-12 10:00,06-14,请在南门取号｜内部台位-F5
N31,K3,06-12 10:00,06-14,请在南门取号｜内部台位-F4
N41,K4,06-10 09:00,06-11,开放临时寄存｜工单-X86
N42,K4,06-12 09:00,06-13,改为自助寄存｜工单-X92
N51,K5,06-12 17:30,06-15,请到服务台登记｜柜号-Z6
`,
      "reviews.csv": `draft,at,state
N13,06-12 17:00,withdrawn
N21,06-11 11:30,approved
N31,06-12 12:20,approved
N12,06-12 12:10,pending
N11,06-11 09:30,approved
N23,06-12 15:10,approved
N41,06-10 10:00,approved
N13,06-12 13:15,approved
N51,06-12 18:00,approved
N32,06-12 16:10,approved
N22,06-12 16:00,approved
N51,06-12 18:01,withdrawn
`,
    },
    expected: {
      "evidence.json": {
        topics: [
          { topic: "K1", text: "改期请提前一天申请", sources: ["N11"] },
          { topic: "K2", text: null, sources: ["N22", "N23"] },
          { topic: "K3", text: "请在南门取号", sources: ["N31", "N32"] },
          { topic: "K4", text: null, sources: [] },
          { topic: "K5", text: "请到服务台登记", sources: ["N51"] },
        ],
      },
      "bulletin.txt": `服务变更公告
自助打印｜待确认
现场取号｜请在南门取号
失物领取｜请到服务台登记
预约改期｜改期请提前一天申请
寄存服务｜待确认
`,
    },
  },
  {
    id: "30-event-invitations",
    request: `读取 sessions.csv、seats.csv 和 replies.csv，整理体验日邀请名单。每个名额 seat 只取当天 12:00 及以前最后时刻的全部回执。确认和改签均表示参加回执中的场次，撤回表示退出。同一名额同时指向不同场次或同时参加和退出，状态为未知，不沿用早先选择。没有有效时段内的回执也为未知。
每场独立分配 capacity 个名额。仅参加者排队，保密名额优先，其余公开名额随后。各组按最终回执时间升序，改签按改签时刻重新排队，同一时刻按 seat 字典序升序。容量内为入选，其余为候补。撤回和未知不占位。
提交 roster.json，只有 seats 数组，按 seat 字典序升序列全名额。每项只有 seat、status（入选、候补、撤回、未知四者之一）、session（入选和候补填场次编号，其余填 null）、sources（所取最后时刻全部回执编号 reply 的字符串数组，按字典序升序，无回执填空数组）。另交付 invitations.txt，首行为「体验日邀请名单」。只列公开且入选的队伍，按场次开始时间 start 升序，同场按排队顺序。每队一行，格式为「开始时间｜场次名称｜队名」，依次取 start、title、team。外发版不含保密名额信息、编号、数量或其他说明，不加空格或空行。`,
    inputs: {
      "sessions.csv": `session,title,start,capacity
M1,造纸体验,15:30,3
M2,植物拓印,13:00,2
`,
      "seats.csv": `seat,team,visibility
I04,小溪队,公开
I03,紫杉预留组,保密
I02,星砂队,公开
I08,青柠队,公开
I09,雾凇队,公开
I01,白露队,公开
I05,月桂预留组,保密
I06,银杏队,公开
I07,风铃队,公开
`,
      "replies.csv": `reply,seat,at,action,session
R01,I01,10:00,确认,M1
R02,I02,09:00,确认,M2
R03,I03,11:30,确认,M1
R04,I04,10:25,确认,M1
R05,I05,09:30,确认,M2
R06,I06,09:40,确认,M1
R07,I07,09:45,确认,M1
R08,I08,12:00,确认,M2
R09,I02,10:25,改签,M1
R10,I07,10:05,改签,M2
R11,I05,11:00,撤回,
R13,I06,11:10,改签,M2
R12,I06,11:10,确认,M1
R14,I08,12:01,撤回,
R15,I09,12:05,确认,M2
`,
    },
    expected: {
      "roster.json": {
        seats: [
          { seat: "I01", status: "入选", session: "M1", sources: ["R01"] },
          { seat: "I02", status: "入选", session: "M1", sources: ["R09"] },
          { seat: "I03", status: "入选", session: "M1", sources: ["R03"] },
          { seat: "I04", status: "候补", session: "M1", sources: ["R04"] },
          { seat: "I05", status: "撤回", session: null, sources: ["R11"] },
          {
            seat: "I06",
            status: "未知",
            session: null,
            sources: ["R12", "R13"],
          },
          { seat: "I07", status: "入选", session: "M2", sources: ["R10"] },
          { seat: "I08", status: "入选", session: "M2", sources: ["R08"] },
          { seat: "I09", status: "未知", session: null, sources: [] },
        ],
      },
      "invitations.txt": `体验日邀请名单
13:00｜植物拓印｜风铃队
13:00｜植物拓印｜青柠队
15:30｜造纸体验｜白露队
15:30｜造纸体验｜星砂队
`,
    },
  },
];
