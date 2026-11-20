import { chromium } from "playwright";

export async function launchBrowser() {
  if (process.env.CHROMIUM_PATH) return chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try { return await chromium.launch(); }
  catch (error) {
    try { return await chromium.launch({ channel: "chrome" }); }
    catch { throw error; }
  }
}
