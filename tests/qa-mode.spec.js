const { chromium } = require("playwright");

const URL = process.env.VN_URL || "http://127.0.0.1:8780/";
const results = [];

function ok(name, cond, detail) {
  results.push({ name, ok: !!cond, detail: detail || "" });
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (detail ? "  — " + String(detail).slice(0, 240) : ""));
}

async function waitFor(fn, timeout, label) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeout) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, 80));
  }
  throw new Error("timeout waiting for " + (label || "condition") + " last=" + JSON.stringify(last));
}

function installSpeechMock() {
  return `
  (function () {
    function makeEvent(text, isFinal) {
      const result = [{ transcript: text, confidence: 0.99 }];
      result.isFinal = isFinal;
      const results = [result];
      results.length = 1;
      results.item = function (i) { return results[i]; };
      return { resultIndex: 0, results: results };
    }
    function MockSR() {
      this.lang = ""; this.interimResults = false; this.continuous = false; this.maxAlternatives = 1;
      this.onstart = this.onresult = this.onerror = this.onend = null;
      this._aborted = false;
      MockSR.instances.push(this);
      MockSR.last = this;
    }
    MockSR.instances = [];
    MockSR.last = null;
    MockSR.prototype.start = function () {
      var self = this;
      setTimeout(function () { if (!self._aborted && self.onstart) self.onstart(); }, 5);
    };
    MockSR.prototype.abort = function () {
      this._aborted = true;
      var self = this;
      if (self.onend) setTimeout(function () { try { self.onend(); } catch (e) {} }, 0);
    };
    MockSR.prototype.stop = function () { this.abort(); };
    MockSR.fire = function (text, opts) {
      opts = opts || {};
      var rec = MockSR.last;
      if (!rec || rec._aborted) throw new Error("no active recognition");
      rec.onresult && rec.onresult(makeEvent(text, true));
      if (opts.duplicateFinal) rec.onresult && rec.onresult(makeEvent(text, true));
      rec.onend && rec.onend();
      if (opts.duplicateEnd) rec.onend && rec.onend();
    };
    window.SpeechRecognition = MockSR;
    window.webkitSpeechRecognition = MockSR;
    window.__MockSR = MockSR;
  })();`;
}

(async () => {
  const browser = await chromium.launch({
    executablePath: "/usr/bin/google-chrome-stable",
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage", "--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    isMobile: true,
    hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  await page.addInitScript(installSpeechMock());
  await page.goto(URL, { waitUntil: "networkidle" });
  await waitFor(() => page.evaluate(() => !!(window.__vn || document.getElementById("overlay"))), 8000, "boot");

  async function snap() {
    return page.evaluate(() => {
      const r = (id) => {
        const el = document.getElementById(id);
        if (!el || el.hidden) return null;
        const b = el.getBoundingClientRect();
        const st = getComputedStyle(el);
        if (st.display === "none" || st.visibility === "hidden") return null;
        return { t: b.top, b: b.bottom, w: b.width, h: b.height, text: (el.textContent || "").trim().slice(0, 80) };
      };
      return {
        state: window.__vn.state(),
        q: window.__vn.question(),
        bubble: window.__vn.bubble(),
        speaking: window.__vn.speaking(),
        listening: window.__vn.listening(),
        leadOpen: window.__vn.leadOpen(),
        href: window.__vn.href(),
        log: window.__vn.speakLog().map((x) => x.text),
        match: window.__vn.matchScript("Доставка грузов"),
        askTop: r("qaAsk"),
        askDock: r("qaAskDock"),
        askOverlay: r("overlayQa"),
        qaList: r("qaList"),
        leadBtn: r("leadBtn"),
        leadOpenBtn: r("leadOpen"),
        viewportH: window.innerHeight,
      };
    });
  }
  async function waitIdle() {
    await waitFor(() => page.evaluate(() => window.__vn && !window.__vn.speaking() && !window.__vn.locked()), 20000, "idle");
    await page.waitForTimeout(200);
  }

  // Overlay always has Q&A entry
  let s = await snap();
  ok("overlay has «Задать вопрос»", s.askOverlay && s.askOverlay.h > 0 && /задать вопрос/i.test(s.askOverlay.text), JSON.stringify(s.askOverlay));

  await page.locator("#overlayQa").tap();
  await waitFor(() => page.evaluate(() => window.__vn && window.__vn.state() === "qa"), 8000, "qa mode");
  await waitIdle();
  s = await snap();
  ok("enters Вопрос — ответ mode", s.state === "qa" && s.qaList && s.qaList.h > 0, "state=" + s.state + " q=" + s.q);
  ok("header «Задать вопрос» visible in QA mode", s.askTop && s.askTop.h > 0, JSON.stringify(s.askTop));
  ok("question buttons shown", s.qaList && s.qaList.h > 0, JSON.stringify(s.qaList));
  ok("mic is off by default (no auto-listen)", !s.listening, "listening=" + s.listening);
  ok("«Доставка грузов» matches business-fit script", s.match && s.match.id === "fit" && s.match.score >= 2, JSON.stringify(s.match));

  const introPlays = s.log.filter((t) => /задайте вопрос голосом/i.test(t)).length;
  ok("QA intro played at most once", introPlays <= 1, "plays=" + introPlays);

  // Voice: Доставка грузов + duplicate finals
  await page.evaluate(() => window.__vn.startListen());
  await page.waitForTimeout(40);
  await page.evaluate(() => window.__MockSR.fire("Доставка грузов", { duplicateFinal: true, duplicateEnd: true }));
  await waitFor(async () => { const x = await snap(); return x.bubble && /доставк|бизнес|ниш/i.test((x.bubble.a || "") + (x.bubble.q || "")); }, 8000, "fit answer");
  await waitIdle();
  s = await snap();
  const fitText = (s.bubble && s.bubble.a) || "";
  const fitPlays = s.log.filter((t) => t === fitText).length;
  ok("voice «Доставка грузов» shows the fit answer once", fitPlays === 1 && /доставк/i.test(fitText), "plays=" + fitPlays + " a=" + fitText.slice(0, 160));
  ok("does not loop how-it-works on delivery phrase", !s.log.some((t) => /клиент слышит вопрос/i.test(t)), s.log.join(" | ").slice(0, 200));
  ok("mic stays off after the answer", !s.listening, "listening=" + s.listening);
  ok("next question buttons remain after the answer", s.qaList && s.qaList.h > 0, JSON.stringify(s.qaList));

  // Repeat same question — no second playback
  await page.evaluate(() => window.__vn.startListen());
  await page.waitForTimeout(40);
  await page.evaluate(() => window.__MockSR.fire("Доставка грузов", { duplicateFinal: true }));
  await page.waitForTimeout(400);
  await waitIdle();
  s = await snap();
  ok("same answer is not played again", s.log.filter((t) => t === fitText).length === 1, "plays=" + s.log.filter((t) => t === fitText).length);

  // Fallback for unknown
  const beforeUnknown = (await snap()).log.length;
  await page.evaluate(() => window.__vn.handleInput("цвет фона в squanch вселенной 12345xyz", "text"));
  await waitIdle();
  s = await snap();
  const fb = (s.bubble && s.bubble.a) || "";
  ok("unknown question gets a short fallback", /кнопк|whatsapp|ватсап|заявк/i.test(fb) && /не совсем поняла/i.test(fb), fb);
  ok("fallback played once and does not loop", s.log.filter((t) => t === fb).length === 1 && s.log.length <= beforeUnknown + 1 && !s.listening, "plays=" + s.log.filter((t) => t === fb).length + " listening=" + s.listening);
  ok("fallback still offers question buttons", s.qaList && s.qaList.h > 0, JSON.stringify(s.qaList));

  // Lead reachable from QA (2 taps)
  ok("WhatsApp button visible in QA mode", s.leadOpenBtn && s.leadOpenBtn.h > 0 && s.leadOpenBtn.t < s.viewportH, JSON.stringify(s.leadOpenBtn));
  await page.locator("#leadOpen").tap();
  await page.waitForTimeout(150);
  await page.fill("#leadName", "Анна");
  await page.fill("#leadPhone", "+7 700 123 45 67");
  await page.waitForTimeout(80);
  s = await snap();
  ok("lead form opens from QA in two taps and wa.me is correct", s.leadOpen && /^https:\/\/wa\.me\/\?text=/.test(s.href || ""), (s.href || "").slice(0, 100));
  const decoded = decodeURIComponent((s.href.split("text=")[1] || "").replace(/\+/g, " "));
  ok("lead text has name and no raw PRICE", /Анна/.test(decoded) && !/PRICE_/.test(decoded), decoded.slice(0, 200));

  ok("no page JS errors", errors.length === 0, errors.join(" | "));

  const failed = results.filter((r) => !r.ok);
  console.log("\n--- " + (results.length - failed.length) + "/" + results.length + " passed ---");
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error("TEST CRASH", err);
  process.exit(2);
});
