export const allocations = [
  {
    id: "24-shared-bills",
    request: `读取 bills.csv、adjustments.csv 和 weights.csv，按团队分摊公共账单，金额单位为分。只处理 posted 账单。每张账单的净额为 cents 加上该账单所有 approved 调整的带符号金额 delta。同一 pool 内同一 team 的权重 weight 先相加。
每张账单独立分摊给同一 pool 的团队。各团队的精确份额为净额乘以团队权重再除以池内总权重。先向下取整，剩下的分按精确份额的小数部分从大到小依次补给各团队，每队最多补 1 分。小数部分相同按 team 字典序升序优先。
提交 summary.json，只有 billCount（处理的账单数）、totalCents（净额总和）和 teams（按 team 字典序升序的数组，每项只有 team 和该团队跨账单分摊总额 cents）。另交付 shares.csv，首行为 bill,team,weight,cents。每张处理的账单与参与分摊的团队每对一行，列出合并权重和补分后的金额，依次按 bill、team 字典序升序。所有数量和金额均为整数，CSV 不加引号、空格或说明。`,
    inputs: {
      "bills.csv": `bill,pool,cents,state
B04,J,1001,posted
B01,G,1000,posted
B02,H,767,posted
B07,G,666,cancelled
B03,G,526,posted
`,
      "adjustments.csv": `bill,delta,state
B01,12,approved
B07,45,approved
B03,-1,approved
B02,12,pending
B01,-11,approved
`,
      "weights.csv": `pool,team,weight
G,T04,3
H,T03,5
G,T02,2
J,T04,1
G,T01,1
H,T02,3
J,T03,1
G,T03,1
H,T01,2
G,T02,1
J,T02,1
`,
    },
    expected: {
      "summary.json": {
        billCount: 4,
        totalCents: 3294,
        teams: [
          { team: "T01", cents: 344 },
          { team: "T02", cents: 1137 },
          { team: "T03", cents: 908 },
          { team: "T04", cents: 905 },
        ],
      },
      "shares.csv": `bill,team,weight,cents
B01,T01,1,125
B01,T02,3,376
B01,T03,1,125
B01,T04,3,375
B02,T01,2,153
B02,T02,3,230
B02,T03,5,384
B03,T01,1,66
B03,T02,3,197
B03,T03,1,65
B03,T04,3,197
B04,T02,1,334
B04,T03,1,334
B04,T04,1,333
`,
    },
  },
  {
    id: "25-inventory-recall",
    request: `读取 lots.csv、moves.csv 和 revisions.csv，计算截至 2028-03-10 当天结束的库存召回量。先用 revisions.csv 更正原始数据。每个 kind 和 id 组合只取 approved 中 rev 数值最大的记录，无获批版本则沿用原值。kind 为 move 时用 value 替换对应流水的数量 units，kind 为 lot 时用 value 替换对应批次的生产日期 made。
只召回 sku 为 Q5 且更正后生产日期在 2028-02-27 至 2028-02-29 之间的批次，含两端。各批次在各仓的期初库存均为零。按流水日期 day 截止到上述盘点日，in 增加库存，out 减少库存。只列期末库存为正的批次与仓库组合，全部库存均召回。
提交 recall.json，只有 lotCount（跨仓去重的实际召回批次数）、totalUnits（召回总件数）和 depots（按 depot 字典序升序的数组，每个有召回的仓库一项，每项只有 depot 和该仓召回件数 units）。另交付 detail.csv，首行为 lot,depot,made,units。每个召回组合一行，列出更正后的生产日期和召回件数，依次按 lot、depot 字典序升序。日期用 YYYY-MM-DD，数量均为整数，CSV 不加引号、空格或说明。`,
    inputs: {
      "lots.csv": `lot,sku,made
L4,Q5,2028-02-29
L1,Q5,2028-02-27
L5,Q8,2028-02-28
L3,Q5,2028-03-01
L2,Q5,2028-02-28
L6,Q5,2028-02-26
`,
      "moves.csv": `move,lot,depot,day,type,units
M08,L3,W2,2028-03-01,in,18
M01,L1,W1,2028-03-01,in,50
M02,L1,W1,2028-03-10,out,9
M03,L1,W2,2028-03-04,in,12
M04,L2,W1,2028-03-03,in,20
M05,L2,W1,2028-03-09,out,20
M06,L2,W3,2028-03-06,in,32
M07,L2,W3,2028-03-11,out,7
M09,L3,W2,2028-03-10,out,6
M10,L3,W3,2028-03-10,in,15
M11,L4,W3,2028-03-02,in,10
M12,L5,W1,2028-03-03,in,25
M13,L6,W2,2028-03-01,in,16
`,
      "revisions.csv": `kind,id,rev,value,state
move,M01,10,44,approved
lot,L3,3,2028-02-29,approved
move,M02,2,14,approved
lot,L4,1,2028-03-01,approved
move,M01,9,48,approved
lot,L3,2,2028-02-26,approved
move,M02,3,19,pending
lot,L1,1,2028-03-01,rejected
`,
    },
    expected: {
      "recall.json": {
        lotCount: 3,
        totalUnits: 101,
        depots: [
          { depot: "W1", units: 30 },
          { depot: "W2", units: 24 },
          { depot: "W3", units: 47 },
        ],
      },
      "detail.csv": `lot,depot,made,units
L1,W1,2028-02-27,30
L1,W2,2028-02-27,12
L2,W3,2028-02-28,32
L3,W2,2028-02-29,12
L3,W3,2028-02-29,15
`,
    },
  },
];
