// Monetary amounts are integer minor units. The fixed answers are
// separately recomputed from the original tables by the offline tests.
export const settlements = [
  {
    id: "21-marketplace-settlement",
    request: `读取 payments.csv、refunds.csv 和 sellers.csv，核对截至 2027-05-31 当天结束的平台结算。只处理当日或更早状态为 paid 的订单。每单净额是支付金额 amount 减去同单截至当日所有 posted 退款，负数也保留。按订单计费，正净额乘商户费率 bp 再除以 10000，四舍五入到分，零或负净额的手续费为零。每单应付为净额减手续费。输入输出金额均为整数分。
提交 settlement.json，只有 sellers（按 seller 升序列出所有商户的数组，每项只有 seller、net、fee、payable，后三项分别合计该商户的净额、手续费和应付）、totalPayable（全部应付合计）。另交付 orders.csv，首行为 order,net,fee,payable。明细按 order 升序列出处理的订单，不加空行。CSV 不加引号、空格或说明。`,
    inputs: {
      "payments.csv":
        "order,seller,date,state,amount\nP4,S2,2027-05-28,paid,80\nP1,S1,2027-05-14,paid,1000\nP3,S2,2027-05-31,paid,1234\nP5,S1,2027-05-01,draft,310\nP2,S1,2027-05-11,paid,500\nP6,S2,2027-06-01,paid,400\n",
      "refunds.csv":
        "order,date,state,amount\nP1,2027-05-31,posted,100\nP2,2027-06-01,posted,170\nP4,2027-05-29,posted,100\nP1,2027-05-20,posted,300\nP3,2027-05-31,posted,234\nP2,2027-05-18,pending,100\nP5,2027-05-02,posted,80\n",
      "sellers.csv": "seller,bp\nS2,175\nS1,250\n",
    },
    expected: {
      "settlement.json": {
        sellers: [
          { seller: "S1", net: 1100, fee: 28, payable: 1072 },
          { seller: "S2", net: 980, fee: 18, payable: 962 },
        ],
        totalPayable: 2034,
      },
      "orders.csv":
        "order,net,fee,payable\nP1,600,15,585\nP2,500,13,487\nP3,1000,18,982\nP4,-20,0,-20\n",
    },
  },
  {
    id: "22-tiered-usage",
    request: `读取 plans.csv、readings.csv 和 updates.csv，结算 2027 年 6 月各客户的数据用量。每个 reading 编号的原用量可以被更正。只采纳 approved 且 posted 不晚于 2027-07-02 的更正，其中 rev 最大的一条生效。set 用新值替换原用量，void 把该条用量归零，无有效更正则用原值。每个客户先合计整月再分段计费，前 limit 单位按 low 分每单位，超出部分按 high 分每单位。无固定费用。
提交 bills.json，只有 accounts 数组，每项只有 account、usage（合计用量）、charge（费用分），按 account 升序列全计划表客户，含零用量。另交付 applied.csv，首行为 reading,rev,usage。按 reading 升序列出每一条原记录最终采纳的版本和用量，未采纳任何更正的版本填 0。用量、版本、费用均为整数。CSV 不加引号、空格或说明。`,
    inputs: {
      "plans.csv": "account,limit,low,high\nB,50,2,8\nC,10,5,9\nA,50,3,6\n",
      "readings.csv":
        "reading,account,usage\nR4,B,35\nR3,A,31\nR5,B,5\nR1,A,19\nR6,C,13\nR2,A,30\n",
      "updates.csv":
        "reading,rev,posted,state,action,value\nR1,3,2027-07-03,approved,set,80\nR4,1,2027-07-01,approved,set,45\nR2,2,2027-07-02,approved,void,0\nR1,2,2027-07-02,approved,set,32\nR6,1,2027-06-29,approved,void,0\nR1,1,2027-06-30,approved,set,15\nR2,1,2027-06-28,approved,set,12\nR5,1,2027-06-30,pending,set,15\nR4,2,2027-07-01,rejected,void,0\n",
    },
    expected: {
      "bills.json": {
        accounts: [
          { account: "A", usage: 63, charge: 228 },
          { account: "B", usage: 50, charge: 100 },
          { account: "C", usage: 0, charge: 0 },
        ],
      },
      "applied.csv":
        "reading,rev,usage\nR1,2,32\nR2,2,0\nR3,0,31\nR4,1,45\nR5,0,5\nR6,1,0\n",
    },
  },
  {
    id: "23-expense-conversion",
    request: `读取 claims.csv、rates.csv 和 caps.csv，核算差旅报销。只取状态为 approved 的单据，负数是冲销。每笔按币种选择 effective 不晚于费用日 spent 的最新汇率，原币分乘 num 再除以 den 换为本币分。每笔单独四舍五入到整数分，正负半分都向远离零的方向取整。按员工汇总后，把报销额限制在零至 cap 分之间，保留未限制前的合计。
提交 payout.json，只有 employees 数组，每项只有 staff、converted（取整后合计）、payout（限制后），按 staff 升序列出上限表全部员工。另交付 conversions.csv，首行为 claim,effective,converted。明细按 claim 升序列出参与换算的单号、实际采用的汇率生效日期和换算后的整数分，日期格式与原表一致。CSV 不加引号、空格或说明。`,
    inputs: {
      "claims.csv":
        "claim,staff,spent,currency,amount,state\nL4,X2,2027-05-06,EUR,150,approved\nL1,X1,2027-05-02,USD,101,approved\nL3,X1,2027-05-04,USD,-11,approved\nL5,X2,2027-05-05,EUR,-20,approved\nL2,X1,2027-05-02,USD,99,approved\nL7,X3,2027-05-05,USD,120,pending\nL6,X3,2027-05-07,EUR,-2,approved\n",
      "rates.csv":
        "currency,effective,num,den\nUSD,2027-05-05,7,5\nEUR,2027-05-05,5,4\nUSD,2027-05-01,3,2\nEUR,2027-04-30,1,1\nUSD,2027-04-28,6,5\n",
      "caps.csv": "staff,cap\nX3,300\nX2,200\nX1,280\n",
    },
    expected: {
      "payout.json": {
        employees: [
          { staff: "X1", converted: 284, payout: 280 },
          { staff: "X2", converted: 163, payout: 163 },
          { staff: "X3", converted: -3, payout: 0 },
        ],
      },
      "conversions.csv":
        "claim,effective,converted\nL1,2027-05-01,152\nL2,2027-05-01,149\nL3,2027-05-01,-17\nL4,2027-05-05,188\nL5,2027-05-05,-25\nL6,2027-05-05,-3\n",
    },
  },
];
