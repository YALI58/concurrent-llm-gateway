/**
 * 批 5 真数据识图验收：UI 状态由真实网关事件/快照驱动
 *  1. 首帧 LIVE 徽章
 *  2. 打 dead 通道 ×20 → UI 灯排 dead 变 OPEN（真熔断反映到 UI）
 *  3. 预算余量随调用下降（stats 轮询反映）
 *  4. 遥测条 dead 行 breaker=OPEN
 */
import puppeteer from "puppeteer-core";

const URL = "http://127.0.0.1:9200/";
let passed = 0, failed = 0;
const ok = (n) => { passed++; console.log(`  [PASS] ${n}`); };
const bad = (n, d) => { failed++; console.log(`  [FAIL] ${n}${d ? " — " + d : ""}`); };

const browser = await puppeteer.launch({
  executablePath: "/usr/bin/chromium",
  headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

try {
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: "networkidle2", timeout: 20000 });
  await page.waitForFunction(() => document.getElementById("demo-badge").textContent.includes("LIVE"), { timeout: 10000 });
  ok("LIVE 徽章（真数据首帧）");

  const budgetBefore = await page.evaluate(async () => (await (await fetch("/gateway/stats")).json()).budgetRemaining);

  // 真打 dead ×20 触发熔断
  await page.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      await fetch("/gateway/call", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "dead", prompt: "x" }),
      }).catch(() => {});
    }
  });

  await page.waitForFunction(
    () => document.querySelector('#alarm-strip .lamp[data-channel="dead"] .st')?.textContent === "OPEN",
    { timeout: 15000, polling: 500 });
  ok("真熔断反映到 UI：dead 灯排 OPEN");

  const deadStrip = await page.$eval('#telemetry-strips .tstrip[data-channel="dead"]', (el) => el.textContent);
  deadStrip.includes("breaker=OPEN") ? ok("遥测条 dead 行 breaker=OPEN") : bad("遥测条 dead", deadStrip.slice(0, 80));

  // 预算只在成功调用时扣：dead 全失败不扣，补 3 次 fast 成功调用验证扣减
  await page.evaluate(async () => {
    for (let i = 0; i < 3; i++) {
      await fetch("/gateway/call", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel: "fast", prompt: "x" }),
      }).catch(() => {});
    }
  });
  await page.waitForFunction(
    () => document.querySelector('#alarm-strip .lamp .st') && true, { timeout: 3000 });
  const budgetAfter = await page.evaluate(async () => (await (await fetch("/gateway/stats")).json()).budgetRemaining);
  budgetAfter < budgetBefore ? ok(`预算余量随成功调用下降 ${budgetBefore} → ${budgetAfter}`) : bad("预算下降", `${budgetBefore}→${budgetAfter}`);
} catch (e) {
  bad("live e2e 中断", String(e).slice(0, 200));
} finally {
  await browser.close();
}

console.log(`\n===== 批5 真数据识图验收: ${passed} passed, ${failed} failed =====`);
process.exit(failed === 0 ? 0 : 1);
