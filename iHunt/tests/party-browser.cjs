const { chromium, expect } = require("@playwright/test");
const fs = require("node:fs");
const base = process.env.IHUNT_TEST_URL || "http://localhost:8081";

(async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH ||
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  const errors = [];
  const hostContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const guestContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  for (const page of [host, guest]) {
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
  }
  for (const page of [host, guest])
    page.on("pageerror", (error) => errors.push(error.message));
  try {
    await host.goto(base, { waitUntil: "domcontentloaded", timeout: 120000 });
    await host
      .getByRole("button", { name: "Skip", exact: true })
      .click({ timeout: 120000 });
    await host
      .getByRole("button", { name: "Play Album Hunt", exact: true })
      .click();
    await host.getByRole("button", { name: "Edit your name" }).click();
    await host.getByLabel("Your name", { exact: true }).fill("Browser Host");
    await host.getByLabel("Your name", { exact: true }).press("Tab");
    await host
      .getByRole("button", { name: "Create a room", exact: true })
      .click();
    await expect(host.getByLabel("Party invite code")).toBeVisible({
      timeout: 30000,
    });
    const code = (
      await host.getByLabel("Party invite code").innerText()
    ).trim();
    await guest.goto(base, { waitUntil: "domcontentloaded" });
    await guest.getByRole("button", { name: "Skip", exact: true }).click();
    await guest
      .getByRole("button", { name: "Join with a room code", exact: true })
      .click();
    await guest.getByRole("button", { name: "Edit your name" }).click();
    await guest.getByLabel("Your name", { exact: true }).fill("Browser Guest");
    await guest.getByLabel("Your name", { exact: true }).press("Tab");
    await guest
      .getByLabel("ROOM CODE", { exact: true })
      .fill(code.toLowerCase());
    await guest.getByRole("button", { name: "Join room", exact: true }).click();
    await expect(guest.getByLabel("Party invite code")).toHaveText(code, {
      timeout: 30000,
    });
    await expect(host.getByText("2/8 players", { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(guest.getByText("2/8 players", { exact: true })).toBeVisible();
    await expect(
      guest.getByRole("button", { name: "Edit game settings", exact: true }),
    ).toHaveCount(0);
    await host
      .getByRole("button", { name: "Edit game settings", exact: true })
      .click();
    await host.getByRole("button", { name: "15s", exact: true }).click();
    await expect(
      guest.getByText("15s per round · 3 lives", { exact: true }),
    ).toBeVisible({ timeout: 30000 });
    await guest
      .getByRole("button", { name: "Ready Up", exact: true })
      .click();
    await expect(guest.getByRole("button", { name: /Starting in/ })).toBeVisible();
    await guest.getByRole("button", { name: /Starting in/ }).click();
    await expect(guest.getByRole("button", { name: "Ready Up", exact: true })).toBeVisible();
    await host
      .getByRole("button", { name: "Done editing", exact: true })
      .click();
    await guest.reload();
    await expect(guest.getByLabel("Party invite code")).toHaveText(code, {
      timeout: 30000,
    });
    await expect(guest.getByRole("button", { name: "Edit your name" })).toHaveText("Browser Guest");
    fs.mkdirSync("preview", { recursive: true });
    await host.screenshot({ path: "preview/party-host.png", fullPage: true });
    await guest.screenshot({ path: "preview/party-guest.png", fullPage: true });
    await host.getByRole("button", { name: "Leave room", exact: true }).click();
    await expect(guest.getByText("1/8 players", { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(
      guest.getByRole("button", { name: "Edit game settings", exact: true }),
    ).toBeVisible();
    await guest
      .getByRole("button", { name: "Leave room", exact: true })
      .click();
    await expect(
      guest.getByRole("button", { name: "Join with a room code", exact: true }),
    ).toBeVisible({ timeout: 30000 });
    if (errors.length) throw new Error(errors.join("\n"));
    console.log(
      "PASS: two isolated browser sessions create/join one room, sync settings/readiness, recover after refresh, transfer host, and leave.",
    );
  } catch (error) {
    fs.mkdirSync("preview", { recursive: true });
    await host
      .screenshot({ path: "preview/party-error.png", fullPage: true })
      .catch(() => {});
    await guest
      .screenshot({ path: "preview/party-guest-error.png", fullPage: true })
      .catch(() => {});
    throw error;
  } finally {
    // Explicitly leave any test rooms on failure, using each guest's own session.
    for (const page of [host, guest]) {
      const leave = page.getByRole("button", {
        name: "Leave room",
        exact: true,
      });
      if (await leave.count()) await leave.click().catch(() => {});
    }
    await browser.close();
  }
})().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
