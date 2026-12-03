const { chromium, expect } = require("@playwright/test");
const fs = require("node:fs");
const jpeg = require("jpeg-js");
const base = process.env.IHUNT_TEST_URL || "http://localhost:8081";
(async () => {
  const browser = await chromium.launch({
    executablePath:
      process.env.CHROME_PATH ||
      "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  });
  const host = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  const guest = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  const errors = [];
  for (const page of [host, guest]) {
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(120000);
    page.on("pageerror", (e) => errors.push(e.message));
  }
  try {
    await host.goto(base, { waitUntil: "domcontentloaded" });
    await host
      .getByRole("button", { name: "Skip", exact: true })
      .click({ timeout: 120000 });
    await host
      .getByRole("button", { name: "Play Album Hunt", exact: true })
      .click();
    await host.getByRole("button", { name: "Edit your name" }).click();
    await host.getByLabel("Your name", { exact: true }).fill("Photo Host");
    await host.getByLabel("Your name", { exact: true }).press("Tab");
    await host
      .getByRole("button", { name: "Create a room", exact: true })
      .click();
    const code = (
      await host.getByLabel("Party invite code").innerText()
    ).trim();
    await host
      .getByRole("button", { name: "Edit game settings", exact: true })
      .click();
    await host.getByRole("button", { name: "60s", exact: true }).click();
    await host.getByRole("button", { name: "1", exact: true }).click();
    await host
      .getByRole("button", { name: "Done editing", exact: true })
      .click();
    await guest.goto(base, { waitUntil: "domcontentloaded" });
    await guest.getByRole("button", { name: "Skip", exact: true }).click();
    await guest
      .getByRole("button", { name: "Join with a room code", exact: true })
      .click();
    await guest.getByRole("button", { name: "Edit your name" }).click();
    await guest.getByLabel("Your name", { exact: true }).fill("Photo Guest");
    await guest.getByLabel("Your name", { exact: true }).press("Tab");
    await guest.getByLabel("ROOM CODE", { exact: true }).fill(code);
    await guest.getByRole("button", { name: "Join room", exact: true }).click();
    await expect(
      host.getByRole("button", { name: "Start the hunt", exact: true }),
    ).toBeDisabled();
    await guest
      .getByRole("button", { name: "Ready Up", exact: true })
      .click();
    await expect(
      host.getByRole("button", { name: "Start the hunt", exact: true }),
    ).toBeEnabled();
    await host
      .getByRole("button", { name: "Start the hunt", exact: true })
      .click();
    await expect(
      host.getByRole("button", { name: "Choose photo", exact: true }),
    ).toBeVisible();
    await expect(
      guest.getByRole("button", { name: "Choose photo", exact: true }),
    ).toBeVisible();
    await expect(host.getByText("GAME CHAT", { exact: true })).toBeVisible();
    await expect(guest.getByText("GAME CHAT", { exact: true })).toBeVisible();
    await host.getByLabel("Chat message").fill("Hello from the host");
    await host
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(guest.getByText("Hello from the host", { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await guest.getByLabel("Chat message").fill("Hello from the guest");
    await guest
      .getByRole("button", { name: "Send message", exact: true })
      .click();
    await expect(host.getByText("Hello from the guest", { exact: true })).toBeVisible({
      timeout: 30000,
    });
    console.log("PASS: host starts and both browsers enter the shared round.");
    const pixels = new Uint8Array(64 * 64 * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = 245;
      pixels[i + 1] = 130;
      pixels[i + 2] = 25;
      pixels[i + 3] = 255;
    }
    const file = {
      name: "test-photo.jpg",
      mimeType: "image/jpeg",
      buffer: jpeg.encode({ width: 64, height: 64, data: pixels }, 65).data,
    };
    async function submit(page) {
      const chooserPromise = page.waitForEvent("filechooser");
      await page
        .getByRole("button", { name: "Choose photo", exact: true })
        .click();
      await (await chooserPromise).setFiles(file);
      await expect(page.getByText(/Prepared photo/)).toBeVisible();
      await page
        .getByRole("button", { name: "Submit photo", exact: true })
        .click();
    }
    await Promise.all([submit(host), submit(guest)]);
    await expect(
      guest.getByText("Reveal & challenge", { exact: true }),
    ).toBeVisible({ timeout: 45000 });
    await guest.reload();
    await expect(
      guest.getByText("Reveal & challenge", { exact: true }),
    ).toBeVisible();
    await guest
      .getByRole("button", { name: "Challenge photo", exact: true })
      .click();
    await guest
      .getByRole("button", { name: "Confirm challenge", exact: true })
      .click();
    await expect(
      host.getByText(/AI confirmed this photo matches\.|AI could not decide\.|AI review unavailable\.|Rejected — loses 1 life this round\./).first(),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      host.getByText(/We have a winner!|It's a draw!/),
    ).toBeVisible({ timeout: 180000 });
    await expect(
      guest.getByText(/We have a winner!|It's a draw!/),
    ).toBeVisible({ timeout: 180000 });
    fs.mkdirSync("preview", { recursive: true });
    await host.screenshot({
      path: "preview/multiplayer-host.png",
      fullPage: true,
    });
    await guest.screenshot({
      path: "preview/multiplayer-guest.png",
      fullPage: true,
    });
    await host
      .getByRole("button", { name: "Return to lobby for rematch", exact: true })
      .click();
    await expect(guest.getByLabel("Party invite code")).toHaveText(code);
    if (errors.length) throw new Error(errors.join("\n"));
    console.log(
      "PASS: both browsers upload photos, recover after refresh, show the AI review, finish the match, and rematch.",
    );
  } catch (e) {
    fs.mkdirSync("preview", { recursive: true });
    for (const [page, name] of [
      [host, "host"],
      [guest, "guest"],
    ])
      await page
        .screenshot({ path: `preview/game-error-${name}.png`, fullPage: true })
        .catch(() => {});
    throw e;
  } finally {
    for (const page of [host, guest]) {
      const leave = page.getByRole("button", { name: /^Leave (room|match)$/ });
      if (await leave.count()) {
        await leave.click().catch(() => {});
        const confirm = page.getByRole("button", {
          name: /^Confirm (leave|forfeit)$/,
        });
        if (await confirm.count()) await confirm.click().catch(() => {});
      }
    }
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
