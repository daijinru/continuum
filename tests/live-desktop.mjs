import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { _electron, expect } from "@playwright/test";

export async function until(label, check, timeout = 120000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await check();
    if (value) {
      console.log(label);
      return value;
    }
    await delay(400);
  }
  throw Error("等待超时：" + label);
}

export function checkMarkerCommand(command, expected) {
  assert.ok(
    [expected, "/bin/zsh -lc '" + expected + "'", "/bin/bash -lc '" + expected + "'"].includes(command),
    "测试只处理约定的临时标记命令",
  );
}

export function liveDesktop(root, executablePath) {
  const profile = join(root, "profile");
  mkdirSync(profile, { recursive: true });
  writeFileSync(join(profile, "language"), "zh-CN");
  let desktop, page, origin;

  async function launch() {
    const args = ["--user-data-dir=" + profile];
    if (!executablePath) args.unshift(resolve("apps/desktop/main.mjs"));
    desktop = await _electron.launch({
      executablePath,
      args,
      env: {
        ...process.env,
        npm_node_execpath: process.execPath,
        CONTINUUM_DATA: join(root, "data"),
        CONTINUUM_SEED: "0",
        PORT: "0",
      },
    });
    if (executablePath) {
      const bundle = await desktop.evaluate(({ app }) => [app.isPackaged, process.execPath, app.getAppPath()]);
      const bin = realpathSync(executablePath);
      assert.deepEqual(bundle, [true, bin, resolve(dirname(bin), "../Resources/app.asar")]);
    }
    page = await desktop.firstWindow();
    await page.locator("textarea").first().waitFor();
    origin = new URL(page.url()).origin;
  }

  async function quit(expectWarning) {
    if (!desktop) return;
    const closed = desktop.waitForEvent("close", { timeout: 30000 });
    await desktop.evaluate(({ app, dialog }, warning) => {
      dialog.showMessageBox = async (opts) => {
        if (!warning || opts.buttons?.[1] !== "完全退出")
          throw Error("意外的退出确认");
        return { response: 1 };
      };
      setImmediate(() => app.quit());
    }, expectWarning);
    await closed;
    desktop = undefined;
    if (origin) await assert.rejects(fetch(origin + "/api/v1/health"));
  }

  async function request(path, body) {
    const headers = body ? {
      "content-type": "application/json",
      "x-continuum-token": (await api("/session")).token,
    } : {};
    return fetch(origin + "/api/v1" + path, {
      method: body ? "POST" : "GET",
      headers,
      body: JSON.stringify(body),
    });
  }

  async function api(path, body) {
    const res = await request(path, body);
    const result = await res.json();
    if (!res.ok) throw Error(result.error);
    return result.data;
  }

  async function send(text) {
    await page.locator("textarea").fill(text);
    await page.getByRole("button", { name: "发送", exact: true }).click();
  }

  async function commission(workspace, instruction) {
    const previous = new Set((await api("/goals")).map(g => g.id));
    await send(instruction);
    const goal = await until("主对话已接单", async () => {
      const created = (await api("/goals")).find(g => !previous.has(g.id));
      if (created) return created;
      const selector = page.getByRole("combobox", { name: "这项委托使用的项目" });
      if (await selector.isVisible()) {
        await selector.selectOption(workspace.id);
        await page.getByRole("button", { name: "使用这个项目", exact: true }).click();
        await expect(selector).toBeHidden();
      }
    });
    assert.equal(goal.workspace_id, workspace.id);
    return goal;
  }

  return { launch, quit, api, request, send, commission,
    get page() { return page; },
    get origin() { return origin; },
  };
}
