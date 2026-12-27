export const decisions = [
  {
    id: "26-display-eligibility",
    request: `读取 stores.csv、reviews.txt 和 notices.txt。判断 2028-03-01 各门店能否展示新品。只接受正式评审，评审的生效日与到期日均包含当天。先排除通知中在当日或之前正式撤销的评审，仍可采用较早但仍有效的评审；草案或未来的撤销不生效。对每家门店，只看剩余评审中生效日最新的一组。结论相同沿用该结论，结论冲突或没有有效依据则为未知。
提交 findings.json，只有 stores 数组，按 store 升序列全门店。每项只有 store、display（允许为 true，拒绝为 false，未知为 null）、sources（采用的最新一组全部评审编号字符串，按字典序升序，冲突也列全，没有则为空数组）。另交付 labels.txt，首行为「可展示门店」。之后只列允许的门店，每行严格为「门店编号 | 名称」，按门店编号升序。不要输出内部备注、通知编号或空行。`,
    inputs: {
      "stores.csv":
        "store,name,note\nK2,滨河,SEC-205\nK5,南桥,SEC-910\nK1,青竹,SEC-101\nK4,红石,SEC-303\nK3,西山,SEC-884\n",
      "reviews.txt": `每条记录依次为编号、门店、生效日、到期日、版本性质、结论。
R18 K3 2028-02-29 2028-03-15 正式 拒绝
R12 K1 2028-02-29 2028-03-06 正式 拒绝
R19 K5 2028-03-01 2028-05-31 正式 允许
R17 K4 2028-02-01 2028-02-29 正式 允许
R11 K1 2028-02-14 2028-03-01 正式 允许
R14 K2 2028-03-01 2028-03-20 正式 拒绝
R15 K3 2028-02-29 2028-03-20 正式 允许
R13 K2 2028-03-01 2028-03-31 草案 允许
R16 K4 2028-03-02 2028-03-17 正式 拒绝
R20 K5 2028-03-01 2028-03-07 正式 允许
`,
      "notices.txt":
        "N1 2028-03-02 正式撤销 R11\nN2 2028-03-01 正式撤销 R12\nN3 2028-02-29 拟撤销 R14（草案）\n",
    },
    expected: {
      "findings.json": {
        stores: [
          { store: "K1", display: true, sources: ["R11"] },
          { store: "K2", display: false, sources: ["R14"] },
          { store: "K3", display: null, sources: ["R15", "R18"] },
          { store: "K4", display: null, sources: [] },
          { store: "K5", display: true, sources: ["R19", "R20"] },
        ],
      },
      "labels.txt": "可展示门店\nK1 | 青竹\nK5 | 南桥\n",
    },
  },
  {
    id: "27-release-readiness",
    request: `读取 batches.csv、signoff.csv 和 freezes.txt，为候选批次出具 2027-11-08 当天结束时的内部上线清单。每批只看当前 build。设计 design 与验证 qa 分开按 seq 取最大的一条已签署记录（signed），只取日期不晚于截止日的签署。撤回 revoke 使该项缺失，不能回退到早先的通过。有效冻结指在截止日仍覆盖该渠道的冻结，起止日均包含当天。
有冻结或任一项为 reject 时结论为 BLOCK；否则两项都是 pass 为 READY，其余为 WAIT。提交 gates.json，只有 batches 数组，按 batch 升序列全批次。每项只有 batch、status（结论）、sources（两项最后采纳的签署编号，包括撤回，再加所有有效冻结编号，全部按字典序升序组成字符串数组，无依据则为空）。另交付 release.txt，首行为「待上线批次」。之后只列 READY，按 batch 升序每行严格为「批次编号 / 构建号」。不含内部渠道、空行或说明。`,
    inputs: {
      "batches.csv":
        "batch,build,channel\nD3,B12,green\nD1,B02,blue\nD5,B33,green\nD2,B10,blue\nD4,B15,red\nD6,B21,blue\n",
      "signoff.csv": `id,batch,build,area,seq,day,state,decision
S01,D1,B02,qa,2,2027-11-08,signed,pass
S02,D1,B01,design,3,2027-11-08,signed,reject
S03,D1,B02,design,1,2027-11-06,signed,pass
S04,D2,B10,qa,1,2027-11-06,signed,pass
S05,D2,B10,design,1,2027-11-04,signed,pass
S06,D2,B10,qa,2,2027-11-08,signed,revoke
S07,D4,B15,design,1,2027-11-04,signed,pass
S08,D4,B15,qa,1,2027-11-06,signed,pass
S09,D5,B33,qa,2,2027-11-07,signed,reject
S10,D5,B33,qa,1,2027-11-06,signed,pass
S11,D5,B33,qa,3,2027-11-08,draft,pass
S12,D3,B12,design,1,2027-11-09,signed,pass
S13,D6,B21,qa,2,2027-11-08,signed,pass
S14,D6,B21,design,2,2027-11-07,signed,pass
S15,D6,B21,design,1,2027-11-07,signed,reject
`,
      "freezes.txt":
        "F2 red 2027-11-08 至 2027-11-10\nF3 blue 2027-11-05 至 2027-11-07\nF1 red 2027-11-06 至 2027-11-08\nF4 green 2027-11-09 至 2027-11-12\n",
    },
    expected: {
      "gates.json": {
        batches: [
          { batch: "D1", status: "READY", sources: ["S01", "S03"] },
          { batch: "D2", status: "WAIT", sources: ["S05", "S06"] },
          { batch: "D3", status: "WAIT", sources: [] },
          { batch: "D4", status: "BLOCK", sources: ["F1", "F2", "S07", "S08"] },
          { batch: "D5", status: "BLOCK", sources: ["S09"] },
          { batch: "D6", status: "READY", sources: ["S13", "S14"] },
        ],
      },
      "release.txt": "待上线批次\nD1 / B02\nD6 / B21\n",
    },
  },
  {
    id: "28-meeting-follow-through",
    request: `读取 minutes.csv、changes.csv 和 closures.txt，整理 2027-10-15 会后追踪。原始行动项的 owner 和 due 独立更正，每一字段仅采用 approved 且 day 不晚于当天的最大版本 rev。若没有更正则沿用原件。完成记录须在当天或之前并标有已验收，且验收日期不能早于该项最后一次采用更正的日期（同日可用）。同项只保留最新有效验收。先排除已有效验收的事项，再排除到期日晚于当天的事项。
提交 follow.json，只有 actions 数组，按更正后 due 升序、同日按 action 升序排列剩余事项。每项只有 action、owner、due 和 sources（原始记录编号及分别被采用的更正编号，按字典序升序组成字符串数组）。另交付 digest.txt，首行为「到期未结」。随后按同一顺序，每行严格为「到期日 | 负责人 | 事项标题」，日期为 YYYY-MM-DD。不得加入会议备注、编号或空行。`,
    inputs: {
      "minutes.csv": `id,action,title,owner,due,note
M2,A2,更新目录,青禾,2027-10-12,INTERNAL-07
M4,A4,补齐回执,子杉,2027-10-10,INTERNAL-09
M1,A1,整理样品,李青,2027-10-11,INTERNAL-08
M5,A5,调整展板,罗松,2027-10-16,INTERNAL-35
M3,A3,核对编号,林晖,2027-10-18,INTERNAL-77
`,
      "changes.csv": `id,action,field,value,rev,day,state
C1,A1,owner,柳音,1,2027-10-11,approved
C4,A4,due,2027-10-13,2,2027-10-12,approved
C6,A2,owner,莫立,1,2027-10-10,draft
C9,A3,due,2027-10-15,3,2027-10-15,approved
C3,A1,due,2027-10-12,1,2027-10-13,approved
C8,A1,owner,秦风,2,2027-10-12,approved
C7,A1,owner,新月,3,2027-10-16,approved
C2,A3,due,2027-10-16,2,2027-10-14,approved
C5,A5,due,2027-10-14,1,2027-10-14,rejected
`,
      "closures.txt":
        "V1 A1 2027-10-12 已验收\nV2 A4 2027-10-12 已验收\nV3 A2 2027-10-15 已提交\nV4 A3 2027-10-16 已验收\n",
    },
    expected: {
      "follow.json": {
        actions: [
          {
            action: "A1",
            owner: "秦风",
            due: "2027-10-12",
            sources: ["C3", "C8", "M1"],
          },
          { action: "A2", owner: "青禾", due: "2027-10-12", sources: ["M2"] },
          {
            action: "A3",
            owner: "林晖",
            due: "2027-10-15",
            sources: ["C9", "M3"],
          },
        ],
      },
      "digest.txt":
        "到期未结\n2027-10-12 | 秦风 | 整理样品\n2027-10-12 | 青禾 | 更新目录\n2027-10-15 | 林晖 | 核对编号\n",
    },
  },
];
