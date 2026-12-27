import { expect, type Page } from "@playwright/test";
import { botCapabilities } from "../../apps/api/src/bot-capabilities.ts";
import { saveBot } from "../../apps/api/src/bots.ts";
import { writeSkill } from "../../apps/api/src/shared-skills.ts";
import { test } from "./chat-fixture.ts";

const profile = { name: "复核员", role: "复核运单", provider: "codex" };
const check = { name: "去重", instructions: "按运单号去重", enabled: true };

function settings(page: Page) {
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const dialog = page.getByRole("dialog");
  return {
    button,
    history: dialog.locator(".skill-history"),
    async open() {
      await button("编辑 Bot").click();
      await dialog.getByText("技能", { exact: true }).click();
    },
    async save() {
      await button("保存设置").click();
      await expect(dialog).toHaveCount(0);
      await page.reload();
    },
  };
}

test("preview, restore and undo one skill without reverting its switch, other skills or access", async ({
  page,
  chats: { server, url },
}) => {
  const format = { name: "汇总", instructions: "写明总数", enabled: true };
  const id = saveBot(server.db, { ...profile, skills: [check, format] });
  const saved = () => botCapabilities(server.db, id);
  const { open, button, save, history } = settings(page);
  await page.goto(url + "/#bots/" + id);
  await open();
  await button(check.name).click();
  await page.getByLabel("技能说明").fill("按订单号去重");
  await page.getByLabel("启用技能 去重").uncheck();
  await button(format.name).click();
  await page.getByLabel("技能说明").fill("按地区汇总");
  await page.getByText("工具与权限", { exact: true }).click();
  await page.getByLabel("强制只读").check();
  await save();
  const edited = saved();
  expect(edited.access?.readOnly).toBe(true);
  expect(edited.skills?.[1].instructions).toBe("按地区汇总");

  await open();
  await button("技能历史").click();
  await expect(history).toContainText(check.instructions);
  await expect(history).toContainText("按订单号去重");
  const source = history.getByRole("combobox", {
    name: "历史技能",
    exact: true,
  });
  await source.selectOption("1");
  await expect(history).toContainText(format.instructions);
  await source.selectOption("0");
  await expect(
    history.getByRole("combobox", { name: "恢复到", exact: true }),
  ).toHaveValue("0");
  await button("恢复到编辑器").click();
  expect(saved()).toEqual(edited);
  await save();
  expect(saved()).toEqual({
    ...edited,
    skills: [
      { ...check, enabled: false },
      { ...format, instructions: "按地区汇总" },
    ],
  });

  await open();
  await button("技能历史").click();
  await expect(
    history
      .getByRole("combobox", { name: "历史版本", exact: true })
      .locator("option"),
  ).toHaveCount(2);
  await expect(history).toContainText("按订单号去重");
  await button("恢复到编辑器").click();
  await save();
  expect(saved()).toEqual(edited);
});

test("a removed shared skill can return as a disabled private copy at phone width", async ({
  page,
  chats: { server, url },
}) => {
  const { name, instructions } = check;
  const shared = writeSkill(server.db, { name, instructions });
  const id = saveBot(server.db, {
    ...profile,
    skills: [{ ...check, shared: { id: shared, revision: 1 } }],
  });
  const { open, button, save, history } = settings(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(url + "/#bots/" + id);
  await open();
  await button("移除技能 去重").click();
  await save();
  expect(botCapabilities(server.db, id).skills).toBeUndefined();
  writeSkill(server.db, { name, instructions: "新规则", revision: 1 }, shared);
  await open();
  await button("技能历史").click();
  await expect(history).toContainText(instructions);
  await expect(
    history.getByRole("combobox", { name: "恢复到", exact: true }),
  ).toHaveValue("new");
  expect(await history.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await button("恢复到编辑器").click();
  await expect(page.getByLabel("启用技能 去重")).not.toBeChecked();
  await save();
  expect(botCapabilities(server.db, id).skills).toEqual([
    { ...check, enabled: false },
  ]);
  expect(
    server.db.must("SELECT instructions FROM shared_skills WHERE id=?", shared)
      .instructions,
  ).toBe("新规则");
});
