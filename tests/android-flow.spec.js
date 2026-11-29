const { chromium } = require("playwright");

const URL = process.env.VN_URL || "http://127.0.0.1:8780/";
const results = [];

function ok(name, cond, detail) {
  results.push({ name, ok: !!cond, detail: detail || "" });
  console.log((cond ? "PASS" : "FAIL") + "  " + name + (detail ? "  — " + String(detail).slice(0, 220) : ""));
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
      this.lang = "";
      this.interimResults = false;
      this.continuous = false;
      this.maxAlternatives = 1;
      this.onstart = this.onresult = this.onerror = this.onend = null;
      this._aborted = false;
      this._started = false;
      MockSR.instances.push(this);
      MockSR.last = this;
    }
    MockSR.instances = [];
    MockSR.last = null;
    MockSR.prototype.start = function () {
      if (this._aborted) return;
      this._started = true;
      var self = this;
      setTimeout(function () { if (!self._aborted && self.onstart) self.onstart(); }, 5);
    };
    MockSR.prototype.abort = function () {
      this._aborted = true;
      this._started = false;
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
  const warns = [];
  page.on("console", (msg) => { if (msg.type() === "warning") warns.push(msg.text()); });

  await page.addInitScript(installSpeechMock());
  await page.goto(URL, { waitUntil: "networkidle" });
  await waitFor(() => page.evaluate(() => !!(window.__vn || document.getElementById("overlay"))), 8000, "boot");

  async function snap() {
    return page.evaluate(() => {
      const dock = document.getElementById("dock");
      const lead = document.getElementById("lead");
      const sheet = document.getElementById("leadSheet");
      const r = (el) => {
        if (!el || el.hidden) return null;
        const b = el.getBoundingClientRect();
        return { t: b.top, b: b.bottom, l: b.left, r: b.right, w: b.width, h: b.height };
      };
      return {
        state: window.__vn.state(),
        step: window.__vn.stepIndex(),
        q: window.__vn.question(),
        bubble: window.__vn.bubble(),
        speaking: window.__vn.speaking(),
        listening: window.__vn.listening(),
        leadOpen: window.__vn.leadOpen(),
        dockHidden: window.__vn.dockHidden(),
        result: window.__vn.resultOpen(),
        price: window.__vn.price(),
        href: window.__vn.href(),
        answers: window.__vn.answers(),
        log: window.__vn.speakLog().map((x) => x.text),
        dock: r(dock),
        lead: r(lead),
        leadBtn: r(document.getElementById("leadBtn")),
        leadName: r(document.getElementById("leadName")),
        leadPhone: r(document.getElementById("leadPhone")),
        sheet: sheet && !sheet.hidden ? r(sheet) : null,
        viewportH: window.innerHeight,
      };
    });
  }

  async function waitIdle() {
    await waitFor(() => page.evaluate(() => window.__vn && !window.__vn.speaking() && !window.__vn.locked()), 20000, "idle");
    await page.waitForTimeout(200);
  }

  // 1. start
  await page.tap("#overlay");
  await waitFor(() => page.evaluate(() => window.__vn && window.__vn.state() === "step"), 8000, "started");
  let s = await snap();
  const greet = s.log[0] || "";
  ok("greeting played once at start", s.log.filter((t) => t === greet).length === 1 && !!greet, "plays=" + s.log.filter((t) => t === greet).length + " text=" + greet);

  // Echo of the site's own TTS must be ignored (no loop, no second greeting)
  await waitIdle();
  const beforeEcho = (await snap()).log.length;
  await page.evaluate(() => window.__vn.startListen());
  await page.waitForTimeout(40);
  const fired = await page.evaluate((text) => {
    try { window.__MockSR.fire(text, { duplicateFinal: true, duplicateEnd: true }); return "ok"; }
    catch (e) { return String(e); }
  }, greet);
  await page.waitForTimeout(400);
  s = await snap();
  ok("echo of TTS is ignored", fired === "ok" && s.log.length === beforeEcho && s.step === 0 && !s.listening, "fired=" + fired + " log=" + s.log.length + " step=" + s.step);
  ok("recognition does not auto-restart after echo", !s.listening, "listening=" + s.listening);

  // 2. "Доставка грузов" with duplicate finals — accept once, no how-script loop
  await waitIdle();
  await page.evaluate(() => window.__vn.startListen());
  await page.waitForTimeout(40);
  await page.evaluate(() => window.__MockSR.fire("Доставка грузов", { duplicateFinal: true, duplicateEnd: true }));
  await waitFor(async () => (await snap()).step === 1 || ((await snap()).bubble && /как это работает/i.test(((await snap()).bubble || {}).q || "")), 8000, "after delivery");
  s = await snap();
  ok("delivery is a niche answer, not a looping script", s.step === 1 && (!s.bubble || !/как это работает/i.test(s.bubble.q || "")), JSON.stringify({ step: s.step, q: s.q, bubble: s.bubble }));
  ok("delivery stored once", s.answers.length === 1 && /^доставка грузов$/i.test((s.answers[0].a || "").trim()), JSON.stringify(s.answers.map((a) => a.a)));

  const howPlays = s.log.filter((t) => /клиент слышит вопрос/i.test(t)).length;
  ok("how-it-works audio not auto-played", howPlays === 0, "plays=" + howPlays);

  // No auto listen after advance
  await waitIdle();
  s = await snap();
  ok("mic stays off after a step (no auto-listen)", !s.listening, "listening=" + s.listening);

  // 3. Each step question plays at most once even if we try to retrigger
  const q1 = s.q;
  const playsBefore = s.log.filter((t) => t === q1).length;
  await page.evaluate(() => window.__vn.handleInput("сколько стоит", "text"));
  await waitIdle();
  s = await snap();
  ok("price FAQ answered without leaving the step", s.step === 1 && s.bubble && /сколько стоит/i.test(s.bubble.q || ""), JSON.stringify(s.bubble));
  const qPlaysAfter = s.log.filter((t) => t === q1).length;
  ok("current question is not re-spoken after FAQ", qPlaysAfter === playsBefore, "before=" + playsBefore + " after=" + qPlaysAfter);
  ok("question text still visible after FAQ", s.q === q1 && !!s.q, s.q);

  // 4. Stop button stops audio; second start of same FAQ audio does not loop
  await page.evaluate(() => {
    const chips = document.querySelectorAll(".chip");
    for (const c of chips) if (/дорого/i.test(c.textContent || "")) { c.click(); return; }
  });
  await page.waitForTimeout(80);
  const speakingDuring = await page.evaluate(() => window.__vn.speaking());
  if (speakingDuring) {
    await page.tap("#stopBtn");
    await page.waitForTimeout(80);
  }
  s = await snap();
  ok("stop button (or already finished) leaves audio off", !s.speaking, "speaking=" + s.speaking);

  // 5. Lead reachable in 2 taps from mid-funnel
  const cta = await page.$("#leadOpen");
  const ctaBox = await cta.boundingBox();
  ok("sticky WhatsApp CTA visible mid-funnel", ctaBox && ctaBox.height > 0 && ctaBox.y < 915, JSON.stringify(ctaBox));
  await page.tap("#leadOpen");
  await page.waitForTimeout(120);
  s = await snap();
  ok("first tap opens the lead form", s.leadOpen && s.lead && s.lead.h > 0, JSON.stringify({ leadOpen: s.leadOpen, lead: s.lead }));
  ok("bottom bar collapses when form is open", s.dockHidden, "dockHidden=" + s.dockHidden);
  const fieldsOnScreen = (s) => [s.lead, s.leadName, s.leadPhone, s.leadBtn].every((b) => b && b.t >= 0 && b.b <= s.viewportH + 2);
  ok("form is fully on screen (not under the dock)", fieldsOnScreen(s), JSON.stringify({ lead: s.lead, name: s.leadName, phone: s.leadPhone, btn: s.leadBtn, vh: s.viewportH }));

  await page.fill("#leadName", "Анна");
  await page.fill("#leadPhone", "+7 700 123 45 67");
  await page.waitForTimeout(80);
  s = await snap();
  ok("wa.me link is placeholder-safe and in the same tab", /^https:\/\/wa\.me\/\?text=/.test(s.href || ""), (s.href || "").slice(0, 120));
  const decoded = decodeURIComponent((s.href.split("text=")[1] || "").replace(/\+/g, " "));
  ok("lead text has name, answers, and no raw PRICE", /Анна/.test(decoded) && /доставка грузов/i.test(decoded) && /Цену назовём при звонке/.test(decoded) && !/PRICE_/.test(decoded), decoded.slice(0, 280));
  ok("console.warn about placeholder WhatsApp", warns.some((w) => /ownerWhatsApp|wa\.me/i.test(w)), warns[0] || "none");

  const linkTarget = await page.getAttribute("#leadBtn", "target");
  ok("WhatsApp link has no target=_blank", !linkTarget || linkTarget === "_self", "target=" + linkTarget);

  // 6. Walk remaining funnel + dual intent, form visible on final step
  await page.evaluate(() => window.__vn.closeLead());
  await page.waitForTimeout(80);
  await page.evaluate(() => window.__vn.handleInput("новый сайт с нуля", "text"));
  await waitIdle();
  await page.evaluate(() => window.__vn.handleInput("сайта нет", "text"));
  await waitIdle();
  await page.evaluate(() => window.__vn.handleInput("больше заявок", "text"));
  await waitIdle();
  await page.evaluate(() => window.__vn.handleInput("изучаю варианты А какой бюджет", "voice"));
  await waitFor(async () => (await snap()).result, 8000, "result");
  await waitIdle();
  s = await snap();
  ok("dual intent reaches package and answers budget", s.result && s.bubble && /сколько|бюджет/i.test((s.bubble.q || "") + (s.bubble.a || "")), JSON.stringify({ price: s.price, bubble: s.bubble, title: s.q }));
  ok("placeholder price hidden on card", s.price === "Цену назовём при звонке", "price=" + s.price);
  ok("final form is open and dock is collapsed", s.leadOpen && s.dockHidden && s.lead && s.lead.h > 0, JSON.stringify({ leadOpen: s.leadOpen, dockHidden: s.dockHidden, lead: s.lead }));
  ok("final form not clipped by sticky bar", fieldsOnScreen(s), JSON.stringify({ lead: s.lead, name: s.leadName, phone: s.leadPhone, btn: s.leadBtn, vh: s.viewportH }));

  // count repeats of package speech
  const pkgPlays = s.log.filter((t) => /вам подойдёт/i.test(t));
  const uniquePkg = {};
  pkgPlays.forEach((t) => { uniquePkg[t] = (uniquePkg[t] || 0) + 1; });
  ok("package line played at most once", Object.values(uniquePkg).every((n) => n <= 1), JSON.stringify(uniquePkg));

  ok("no page JS errors", errors.length === 0, errors.join(" | "));

  const failed = results.filter((r) => !r.ok);
  console.log("\n--- " + (results.length - failed.length) + "/" + results.length + " passed ---");
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})().catch((err) => {
  console.error("TEST CRASH", err);
  process.exit(2);
});
