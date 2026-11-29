/* Голосовой продающий сайт. Движок без авто-цикла: микрофон только по нажатию. */
(function () {
  "use strict";

  var DEFAULT_PHRASES = {
    notUnderstood: "Не расслышала. Нажмите на микрофон или выберите кнопку.",
    unknownQuestion: "Не совсем поняла вопрос. Выберите тему кнопкой или оставьте заявку в WhatsApp — ответим на звонке.",
    qaIntro: "Задайте вопрос голосом или выберите тему.",
    noPrice: "Цену назовём при звонке"
  };
  var DEFAULT_TEMPLATE = "Здравствуйте! Заявка с сайта «{brand}».\nИмя: {name}\nWhatsApp: {phone}\n\n{answers}\n\nПодходит: {package}\nЦена: {price}";
  var STOP = ("а и в во на у к с со по о об от до из за я мы вы ты он она они мне нам вам вас меня " +
    "это эта этот как что ли же бы ну вот так там тут мой моя мое мои наш ваш ваша для или но еще уже очень просто " +
    "хочу хотим хотел хотела нужно нужен нужна надо можно").split(" ");
  var ORDINALS = [["1", "один", "одна", "первый", "первая", "первое", "первую"], ["2", "два", "две", "второй", "вторая", "второе", "вторую"],
    ["3", "три", "третий", "третья", "третье", "третью"], ["4", "четыре", "четвертый", "четвертая", "четвертое", "четвертую"]];

  function norm(s) {
    return String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[^a-zа-я0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  }
  function stem(w) { return w.length <= 4 ? w : w.slice(0, Math.max(4, w.length - 2)); }
  function tokens(s) { return norm(s).split(" ").filter(function (t) { return t && STOP.indexOf(t) === -1; }); }
  function tokMatch(a, b) {
    var sa = stem(a), sb = stem(b);
    var short = sa.length <= sb.length ? sa : sb, long = short === sa ? sb : sa;
    if (short.length < 3) return a === b;
    if (short.length < 4) return a === b || sa === sb;
    return long.indexOf(short) === 0;
  }
  function score(text, phrases) {
    var user = tokens(text), total = 0;
    if (!user.length) return 0;
    (phrases || []).forEach(function (ph) {
      var kt = tokens(ph);
      if (!kt.length) return;
      var hits = kt.filter(function (k) { return user.some(function (u) { return tokMatch(u, k); }); }).length;
      if (hits === kt.length) total += 2 * kt.length;
      else if (hits) total += 0.5 * hits;
    });
    return total;
  }
  function stripEmoji(s) { return String(s || "").replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, "").trim(); }
  function hashText(text) {
    var bytes = new TextEncoder().encode(String(text));
    var h = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return ("0000000" + h.toString(16)).slice(-8);
  }
  function phrasesOf(cfg) {
    var p = {}, k;
    for (k in DEFAULT_PHRASES) p[k] = DEFAULT_PHRASES[k];
    for (k in (cfg.phrases || {})) if (cfg.phrases[k]) p[k] = cfg.phrases[k];
    return p;
  }
  function scriptItemsOf(c) {
    var s = (c || {}).scripts;
    if (Array.isArray(s)) return s;
    if (s && Array.isArray(s.items)) return s.items;
    return (c && c.faq) || [];
  }
  function packageSpeech(pkg) {
    return (pkg.speak || ("Вам подойдёт: " + stripEmoji(pkg.title) + ". Точную цену назовём при звонке.")).trim();
  }
  function spokenTexts(cfg) {
    var out = [], ph = phrasesOf(cfg);
    function add(t) { t = String(t || "").trim(); if (t && out.indexOf(t) === -1) out.push(t); }
    add(cfg.greeting);
    (cfg.steps || []).forEach(function (s) { add(s.speak || s.question); });
    (cfg.packages || []).forEach(function (p) { add(packageSpeech(p)); });
    add(cfg.leadText); add(cfg.finalText);
    scriptItemsOf(cfg).forEach(function (f) { add(f.a); });
    add(ph.notUnderstood); add(ph.unknownQuestion); add(ph.qaIntro);
    return out;
  }
  function waDigits(v) {
    var raw = String(v || "").trim();
    if (!raw || /owner_whatsapp|xxxx|укажите|заглушк/i.test(raw)) return "";
    var d = raw.replace(/\D/g, "");
    if (d.length === 11 && d[0] === "8") d = "7" + d.slice(1);
    if (d.length === 10) d = "7" + d;
    return d.length >= 10 && d.length <= 15 ? d : "";
  }
  function isPlaceholderPrice(v) {
    return !v || /PRICE_|OWNER_|XXXX|укажите|заглушк/i.test(String(v));
  }
  function displayPrice(v, fallback) {
    return isPlaceholderPrice(v) ? (fallback || DEFAULT_PHRASES.noPrice) : String(v);
  }
  function assetVer() {
    var s = document.querySelector("script[src*='app.js']");
    var m = s && /[?&]v=([^&]+)/.exec(s.src);
    return (m && m[1]) || "1";
  }
  var VER = assetVer();
  function withVer(url) {
    if (!url) return url;
    return url + (url.indexOf("?") >= 0 ? "&" : "?") + "v=" + encodeURIComponent(VER);
  }

  window.VoiceSite = { norm: norm, score: score, spokenTexts: spokenTexts, hashText: hashText, waDigits: waDigits, packageSpeech: packageSpeech, DEFAULT_PHRASES: DEFAULT_PHRASES, DEFAULT_TEMPLATE: DEFAULT_TEMPLATE };

  if (!document.getElementById("app")) return;

  var $ = function (id) { return document.getElementById(id); };
  var els = {};
  ["app", "overlay", "overlayTitle", "overlaySub", "brandMark", "brandName", "brandTagline", "soundBtn", "stopBtn", "progress", "history",
    "scroll", "stage", "micBtn", "status", "interim", "bubble", "bubbleQ", "bubbleA", "question", "options", "textForm", "textInput",
    "result", "pkgEmoji", "pkgTitle", "pkgPrice", "pkgText", "leadMount", "lead", "leadSheet", "leadTitle", "leadText", "leadName",
    "leadPhone", "leadError", "leadBtn", "leadOpen", "leadClose", "done", "restartBtn", "dock", "faqBar", "faqChips", "toast",
    "qaAsk", "qaAskDock", "overlayQa", "sheetQa", "resultQa", "qaKicker", "qaBack", "qaList"
  ].forEach(function (id) { els[id] = $(id); });

  var cfg = null, ph = DEFAULT_PHRASES;
  var stepIndex = 0, answers = [], lastFaq = null, chosenPkg = null, state = "idle", beforeQa = "step";
  var soundOn = true, manifest = {}, player = new Audio(), voice = null;
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  var rec = null, listening = false, recGen = 0, failStreak = 0, speakToken = 0;
  var speaking = false, audioLockUntil = 0, lastSpoken = "", playedKey = {}, lastHeard = { text: "", at: 0 };
  var speakLog = [];

  function toast(msg) {
    els.toast.textContent = msg; els.toast.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(function () { els.toast.hidden = true; }, 3500);
  }
  function setStatus(t) { els.status.textContent = t || ""; }
  function nowLocked() { return speaking || Date.now() < audioLockUntil; }

  function lum(hex) {
    var h = String(hex || "").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6) return 0;
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  }
  function applyTheme(t) {
    if (!t) return;
    var r = document.documentElement;
    if (t.bg) r.style.setProperty("--bg", t.bg);
    if (t.accent) r.style.setProperty("--accent", t.accent);
    if (t.accent2) r.style.setProperty("--accent-2", t.accent2);
    var acc = t.accent || getComputedStyle(r).getPropertyValue("--accent").trim();
    r.style.setProperty("--on-accent", lum(acc) > 0.6 ? "#0b1020" : "#fff");
  }
  function pickVoice() {
    if (!window.speechSynthesis) return null;
    var ru = speechSynthesis.getVoices().filter(function (v) { return /^ru/i.test(v.lang); });
    var prefs = [/google/i, /neural|natural|online/i, /svetlana|dariya|milena|alena|irina|elena/i];
    for (var i = 0; i < prefs.length; i++) { var v = ru.find(function (x) { return prefs[i].test(x.name); }); if (v) return (voice = v); }
    return (voice = ru[0] || null);
  }

  function setStopVisible(on) {
    if (els.stopBtn) els.stopBtn.hidden = !on;
  }

  function stopSpeak() {
    speakToken++;
    speaking = false;
    try { player.onended = player.onerror = null; player.pause(); player.removeAttribute("src"); player.load(); } catch (e) { /* ignore */ }
    if (window.speechSynthesis) speechSynthesis.cancel();
    els.app.classList.remove("speaking");
    setStopVisible(false);
  }

  function lockAfterAudio() {
    speaking = false;
    audioLockUntil = Date.now() + 500;
    els.app.classList.remove("speaking");
    setStopVisible(false);
  }

  function speakTts(text, done) {
    if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return done();
    if (!voice) pickVoice();
    var parts = String(text).match(/[^.!?…]+[.!?…]*/g) || [text], i = 0, my = speakToken;
    var guard = setTimeout(function () { if (my === speakToken) { speechSynthesis.cancel(); done(); } }, 2500 + text.length * 110);
    (function next() {
      if (my !== speakToken) return clearTimeout(guard);
      if (i >= parts.length) { clearTimeout(guard); return done(); }
      var u = new SpeechSynthesisUtterance(parts[i++].trim());
      u.lang = "ru-RU"; if (voice) u.voice = voice; u.rate = 1; u.pitch = 1.05;
      u.onend = next; u.onerror = next;
      speechSynthesis.speak(u);
    })();
  }

  /* Текст одного шага звучит не больше одного раза. Повторный вызов с тем же ключом игнорируется. */
  function speak(text, onend, key) {
    text = String(text || "").trim();
    var k = key || ("t:" + text);
    if (playedKey[k]) {
      if (onend) setTimeout(onend, 0);
      return;
    }
    playedKey[k] = true;
    stopListen("audio");
    stopSpeak();
    var my = speakToken;
    lastSpoken = text;
    speakLog.push({ t: Date.now(), text: text, key: k });
    var done = function () {
      if (my !== speakToken) return;
      lockAfterAudio();
      if (onend) onend();
    };
    if (!soundOn || !text) return setTimeout(done, 0);
    speaking = true;
    els.app.classList.add("speaking");
    setStopVisible(true);
    var m = manifest[hashText(text)];
    if (m && m.t === text) {
      player.src = withVer(m.f);
      player.onended = done;
      player.onerror = function () { if (my === speakToken) speakTts(text, done); };
      var p = player.play();
      if (p && p.catch) p.catch(function () { if (my === speakToken) speakTts(text, done); });
      setTimeout(function () { if (my === speakToken && speaking) done(); }, 20000);
    } else speakTts(text, done);
  }

  function stopListen(/* reason */) {
    recGen++;
    if (rec) {
      rec.onresult = rec.onend = rec.onerror = rec.onstart = null;
      try { rec.abort(); } catch (e) { /* ignore */ }
    }
    rec = null;
    listening = false;
    els.app.classList.remove("listening");
    els.interim.hidden = true;
  }

  function isEcho(text) {
    var n = norm(text), s = norm(lastSpoken);
    if (!n || !s) return false;
    if (n === s) return true;
    if (s.length >= 12 && n.length >= 8 && s.indexOf(n) !== -1) return true;
    if (n.length >= 16 && s.length >= 8 && n.indexOf(s) !== -1) return true;
    return false;
  }

  function isDupHeard(text) {
    var n = norm(text);
    if (!n) return true;
    var t = Date.now();
    if (n === lastHeard.text && t - lastHeard.at < 2500) return true;
    lastHeard = { text: n, at: t };
    return false;
  }

  function startListen() {
    if (!SR) { toast("Голосовой ввод работает в Chrome. Выберите кнопку или напишите."); if (els.textInput) els.textInput.focus(); return; }
    if (nowLocked()) return;
    stopSpeak();
    stopListen();
    if (Date.now() < audioLockUntil) return;
    var my = ++recGen;
    rec = new SR();
    rec.lang = "ru-RU"; rec.interimResults = true; rec.maxAlternatives = 3; rec.continuous = false;
    var finalText = "";
    var handled = false;
    rec.onstart = function () {
      if (my !== recGen) return;
      listening = true;
      els.app.classList.add("listening");
      setStatus("🎙 Слушаю… Нажмите ещё раз, чтобы остановить");
    };
    rec.onresult = function (ev) {
      if (my !== recGen) return;
      if (nowLocked()) return;
      var interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var piece = (ev.results[i][0].transcript || "").trim();
        if (!ev.results[i].isFinal) { interim += piece; continue; }
        var cur = finalText.trim();
        var np = norm(piece), nc = norm(cur);
        if (!piece) continue;
        if (!cur) finalText = piece + " ";
        else if (np === nc || (nc && nc.indexOf(np) !== -1)) { /* повторный final — отбрасываем */ }
        else if (np.indexOf(nc) !== -1) finalText = piece + " ";
        else finalText = cur + " " + piece + " ";
      }
      els.interim.hidden = !(interim || finalText);
      els.interim.textContent = "«" + (finalText || interim).trim() + "»";
    };
    rec.onerror = function (ev) {
      if (my !== recGen) return;
      if (ev.error === "not-allowed" || ev.error === "service-not-allowed") {
        toast("Нет доступа к микрофону — ответьте кнопкой или текстом");
      }
    };
    rec.onend = function () {
      if (my !== recGen) return;
      listening = false;
      els.app.classList.remove("listening");
      setStatus("");
      els.interim.hidden = true;
      if (handled) return;
      handled = true;
      if (nowLocked()) return;
      var text = finalText.trim();
      if (!text) return;
      failStreak = 0;
      handleInput(text, "voice");
    };
    try { rec.start(); } catch (e) { listening = false; }
  }

  /* Микрофон включается ТОЛЬКО по нажатию. После конца распознавания — не перезапускаем. */
  function onMicTap() {
    if (speaking) { stopSpeak(); lockAfterAudio(); setStatus("Звук остановлен"); return; }
    if (listening) { stopListen("user"); setStatus(""); return; }
    if (Date.now() < audioLockUntil) {
      setTimeout(function () { if (!listening && !speaking) startListen(); }, Math.max(0, audioLockUntil - Date.now()) + 20);
      return;
    }
    startListen();
  }

  function renderProgress() {
    var n = (cfg.steps || []).length + 1, html = "";
    for (var i = 0; i < n; i++) html += '<span class="' + (i < stepIndex ? "on" : i === stepIndex ? "cur" : "") + '"></span>';
    els.progress.innerHTML = html;
  }
  function pushHistory(q, a) {
    var d = document.createElement("div"); d.className = "hist";
    var s1 = document.createElement("span"); s1.textContent = q;
    var s2 = document.createElement("b"); s2.textContent = a;
    d.appendChild(s1); d.appendChild(s2); els.history.appendChild(d); els.history.scrollTop = 1e6;
  }

  function showStep(silent) {
    var step = cfg.steps[stepIndex];
    if (!step) return showResult();
    state = "step";
    lastFaq = null;
    els.stage.hidden = false;
    els.result.hidden = true;
    if (els.textForm) els.textForm.hidden = false;
    els.question.textContent = step.question;
    els.options.innerHTML = "";
    (step.options || []).slice(0, 4).forEach(function (o) {
      var b = document.createElement("button"); b.type = "button"; b.className = "opt";
      b.textContent = o.label;
      b.addEventListener("click", function () { choose(o, o.label, "button"); });
      els.options.appendChild(b);
    });
    els.textInput.value = "";
    renderProgress();
    if (!silent) speak(step.speak || step.question, null, "step:" + stepIndex);
  }

  function choose(opt, raw, source, opts) {
    var step = cfg.steps[stepIndex]; if (!step) return;
    stopListen("choose");
    var label = opt ? stripEmoji(opt.label) : String(raw || "").trim();
    var stored = (source !== "button" && raw) ? String(raw).trim() : label;
    answers.push({ q: step.question, a: stored, pkg: opt && opt.pkg, own: !opt });
    pushHistory(step.question, (source === "button" ? "" : "🗣 ") + stored);
    els.bubble.hidden = true;
    stepIndex++;
    if (stepIndex >= cfg.steps.length) showResult(opts && opts.silent);
    else showStep(opts && opts.silent);
  }

  function pickPackage() {
    var pk = cfg.packages || []; if (!pk.length) return null;
    var counts = {};
    answers.forEach(function (a) { if (a.pkg) counts[a.pkg] = (counts[a.pkg] || 0) + 1; });
    var best = null, bestScore = -1;
    pk.forEach(function (p) {
      var s = counts[p.id] || 0;
      if (s > bestScore) { best = p; bestScore = s; }
    });
    if (bestScore > 0) return best;
    var def = cfg.defaultPackage;
    return pk.filter(function (p) { return p.id === def; })[0] || pk[0];
  }

  function showResult(silent) {
    state = "result";
    stopListen("result");
    chosenPkg = pickPackage();
    els.stage.hidden = true;
    els.result.hidden = false;
    els.done.hidden = true;
    stepIndex = (cfg.steps || []).length;
    renderProgress();
    var p = chosenPkg || { emoji: "✅", title: cfg.resultTitle || "Персональное предложение", description: "Подберём решение под ваши ответы." };
    els.pkgEmoji.textContent = p.emoji || "✅";
    els.pkgTitle.textContent = stripEmoji(p.title);
    els.pkgPrice.textContent = displayPrice(p.price, ph.noPrice);
    els.pkgText.textContent = p.description || "";
    if (els.leadText) els.leadText.textContent = cfg.leadText || "";
    placeLeadInResult();
    openLead(true);
    if (!silent) speak(packageSpeech(p), null, "pkg:" + (p.id || "x"));
  }

  function answersText() {
    return answers.map(function (a) { return "• " + a.q + " — " + a.a; }).join("\n");
  }
  function ownerNumber() {
    return waDigits(cfg.ownerWhatsApp || cfg.whatsapp);
  }
  function leadMessage() {
    var p = chosenPkg || {};
    var map = {
      brand: cfg.brand || "",
      name: (els.leadName && els.leadName.value.trim()) || "—",
      phone: (els.leadPhone && els.leadPhone.value.trim()) || "—",
      answers: answersText() || "—",
      "package": stripEmoji(p.title || "—"),
      price: displayPrice(p.price, ph.noPrice)
    };
    return String(cfg.messageTemplate || DEFAULT_TEMPLATE).replace(/\{(\w+)\}/g, function (_, k) { return k in map ? map[k] : "{" + k + "}"; });
  }
  function whatsappHref() {
    var msg = leadMessage();
    var digits = ownerNumber();
    if (!digits) {
      console.warn("ownerWhatsApp в config.json ещё не задан (заглушка OWNER_WHATSAPP). Открываю https://wa.me/?text=… — человек сам выберет контакт.");
      return "https://wa.me/?text=" + encodeURIComponent(msg);
    }
    return "https://wa.me/" + digits + "?text=" + encodeURIComponent(msg);
  }
  function updateLeadHref() {
    if (!els.leadBtn) return;
    els.leadBtn.setAttribute("href", whatsappHref());
    els.leadBtn.setAttribute("target", "_self");
    els.leadBtn.removeAttribute("rel");
  }

  function placeLeadInSheet() {
    if (els.lead && els.leadSheet) {
      var card = els.leadSheet.querySelector(".sheet-card") || els.leadSheet;
      card.appendChild(els.lead);
    }
  }
  function placeLeadInResult() {
    if (els.lead && els.leadMount) els.leadMount.appendChild(els.lead);
  }

  function openLead(fromResult) {
    document.body.classList.add("lead-open");
    if (els.dock) els.dock.hidden = true;
    els.lead.hidden = false;
    if (fromResult) {
      placeLeadInResult();
      if (els.leadSheet) els.leadSheet.hidden = true;
      requestAnimationFrame(function () {
        if (els.lead && els.lead.scrollIntoView) els.lead.scrollIntoView({ block: "start", inline: "nearest" });
      });
    } else {
      placeLeadInSheet();
      if (els.leadSheet) els.leadSheet.hidden = false;
    }
    updateLeadHref();
    if (els.leadError) els.leadError.hidden = true;
  }

  function closeLead() {
    if (state === "result") return;
    document.body.classList.remove("lead-open");
    if (els.leadSheet) els.leadSheet.hidden = true;
    if (els.dock) els.dock.hidden = false;
  }

  function validLead() {
    var name = ((els.leadName && els.leadName.value) || "").trim();
    var phone = ((els.leadPhone && els.leadPhone.value) || "").trim();
    var digits = phone.replace(/\D/g, "");
    if (name.length < 2) {
      if (els.leadError) { els.leadError.hidden = false; els.leadError.textContent = "Укажите имя"; }
      return null;
    }
    if (digits.length < 10) {
      if (els.leadError) { els.leadError.hidden = false; els.leadError.textContent = "Укажите номер WhatsApp полностью"; }
      return null;
    }
    if (els.leadError) els.leadError.hidden = true;
    return { name: name, phone: phone };
  }

  function onLeadClick(e) {
    var v = validLead();
    if (!v) { e.preventDefault(); return; }
    updateLeadHref();
    /* Только синхронный переход по <a href> в той же вкладке — window.open Android режет. */
    if (els.done) {
      els.done.textContent = "✅ " + (cfg.finalText || "Готово! С вами свяжутся.");
      els.done.hidden = false;
    }
  }

  function scriptItems() { return scriptItemsOf(cfg); }

  function renderQaList(current) {
    if (!els.qaList) return;
    var list = scriptItems();
    els.qaList.innerHTML = "";
    els.qaList.hidden = false;
    list.forEach(function (f) {
      var b = document.createElement("button"); b.type = "button";
      b.className = "chip" + (current && (current.id || current.q) === (f.id || f.q) ? " cur" : "");
      b.textContent = f.chip || f.q;
      b.addEventListener("click", function () { showFaq(f, "chip"); });
      els.qaList.appendChild(b);
    });
  }

  function enterQa(opts) {
    opts = opts || {};
    if (state !== "qa") beforeQa = state === "idle" ? "step" : state;
    closeLeadSoft();
    state = "qa";
    document.body.classList.add("qa-mode");
    els.stage.hidden = false;
    if (els.result) els.result.hidden = true;
    if (els.qaKicker) els.qaKicker.hidden = false;
    if (els.qaBack) els.qaBack.hidden = false;
    els.question.textContent = "Спросите голосом или выберите тему";
    if (els.options) els.options.innerHTML = "";
    if (els.textForm) els.textForm.hidden = false;
    if (els.textInput) els.textInput.placeholder = "✍️ Напишите вопрос своими словами…";
    renderQaList(null);
    setStatus("");
    if (opts.speakIntro) speak(ph.qaIntro || "Задайте вопрос голосом или выберите тему.", null, "qa:intro");
  }

  function leaveQa() {
    document.body.classList.remove("qa-mode");
    if (els.qaKicker) els.qaKicker.hidden = true;
    if (els.qaBack) els.qaBack.hidden = true;
    if (els.qaList) els.qaList.hidden = true;
    els.bubble.hidden = true;
    if (els.textInput) els.textInput.placeholder = "✍️ Или напишите своими словами…";
    if (beforeQa === "result") showResult(true);
    else showStep(true);
  }

  function closeLeadSoft() {
    if (state === "result" && document.body.classList.contains("lead-open")) {
      /* с заявки на финальном шаге уходим в вопросы, форму можно закрыть */
    }
    document.body.classList.remove("lead-open");
    if (els.leadSheet) els.leadSheet.hidden = true;
    if (els.dock) els.dock.hidden = false;
  }

  function showUnknown(text) {
    els.bubbleQ.textContent = "❓ " + text;
    els.bubbleA.textContent = ph.unknownQuestion;
    els.bubble.hidden = false;
    if (state === "qa") renderQaList(null);
    speak(ph.unknownQuestion, null, "unknown:" + (state === "qa" ? "qa" : stepIndex) + ":" + norm(text));
  }

  function showFaq(f, source) {
    if (!f) return;
    stopListen("faq");
    lastFaq = f.id || f.q;
    els.bubbleQ.textContent = "❓ " + (f.q || f.chip);
    els.bubbleA.textContent = f.a;
    els.bubble.hidden = false;
    if (state === "qa") {
      els.question.textContent = "Можно спросить ещё или оставить заявку";
      renderQaList(f);
    } else if (state === "result") {
      els.stage.hidden = false;
    }
    /* Вопрос шага остаётся на экране и НЕ переозвучивается. Один раз на ответ. */
    speak(f.a, null, "faq:" + (state === "qa" ? "qa" : stepIndex) + ":" + (f.id || f.q));
  }

  function renderFaq() {
    var list = scriptItems();
    if (!els.faqBar) return;
    els.faqBar.hidden = !list.length;
    els.faqChips.innerHTML = "";
    list.forEach(function (f) {
      var b = document.createElement("button"); b.type = "button"; b.className = "chip";
      b.textContent = f.chip || f.q;
      b.addEventListener("click", function () { showFaq(f, "chip"); });
      els.faqChips.appendChild(b);
    });
  }

  function matchScript(text) {
    return bestOf(scriptItems(), text, function (f) { return (f.keywords || []).concat([f.q, f.chip, f.id]); });
  }

  function bestOf(list, text, getPhrases) {
    var best = null, bs = 0;
    (list || []).forEach(function (x) { var s = score(text, getPhrases(x)); if (s > bs) { bs = s; best = x; } });
    return { item: best, score: bs };
  }
  function ordinal(text, opts) {
    var n = norm(text).split(" ");
    if (n.length > 3) return null;
    for (var i = 0; i < ORDINALS.length && i < opts.length; i++) if (ORDINALS[i].some(function (w) { return n.indexOf(w) !== -1; })) return opts[i];
    return null;
  }

  function handleInput(raw, source) {
    var text = String(raw || "").trim(); if (!text) return;
    if (source === "voice") {
      if (nowLocked()) return;
      if (isEcho(text)) return;
      if (isDupHeard(text)) return;
    }
    stopListen("input");
    var n = norm(text);
    var isQ = /\?/.test(text) || /^(а )?(как|сколько|почему|зачем|когда|где|можно|есть ли|какой|какая|какие|какое|кто|чем|что если|а если|вы )/.test(n);
    var faq = matchScript(text);
    var faqOk = faq.item && faq.score >= 2 && (source === "chip" || isQ || (faq.item.id || faq.item.q) !== lastFaq);
    /* В режиме «Вопрос — ответ» любая фраза ищется только среди скриптов, воронка не двигается. */
    if (state === "qa") {
      if (faq.item && faq.score >= 2) return showFaq(faq.item, source);
      return showUnknown(text);
    }
    if (state !== "step") {
      if (faqOk) return showFaq(faq.item, source);
      if (source === "voice" || source === "text") return showUnknown(text);
      return;
    }
    var step = cfg.steps[stepIndex], opts = (step.options || []).slice(0, 4);
    var opt = bestOf(opts, text, function (o) { return (o.keywords || []).concat([stripEmoji(o.label)]); });
    var optOk = opt.item && opt.score >= 1.5;
    var ord = !optOk && ordinal(text, opts);
    /* И ответ шага, и вопрос из FAQ в одной фразе — принимаем оба. */
    if (optOk && faqOk) {
      choose(opt.item, text, source, { silent: true });
      showFaq(faq.item);
      return;
    }
    if (faqOk && isQ && !optOk) return showFaq(faq.item);
    if (optOk) return choose(opt.item, text, source);
    if (ord) return choose(ord, text, source);
    if (faqOk) return showFaq(faq.item);
    if (isQ) return showUnknown(text);
    if (n.length >= 2 && step.allowOwn !== false) return choose(null, text, source);
    speak(ph.notUnderstood, null, "miss:" + stepIndex + ":" + failStreak);
  }

  function restart() {
    stopSpeak();
    stopListen("restart");
    stepIndex = 0; answers = []; chosenPkg = null; lastFaq = null;
    playedKey = {}; lastSpoken = ""; lastHeard = { text: "", at: 0 };
    els.history.innerHTML = "";
    if (els.textForm) els.textForm.hidden = false;
    if (els.leadError) els.leadError.hidden = true;
    if (els.done) els.done.hidden = true;
    els.bubble.hidden = true;
    document.body.classList.remove("qa-mode");
    if (els.qaKicker) els.qaKicker.hidden = true;
    if (els.qaBack) els.qaBack.hidden = true;
    if (els.qaList) els.qaList.hidden = true;
    closeLead();
    document.body.classList.remove("lead-open");
    if (els.dock) els.dock.hidden = false;
    placeLeadInSheet();
    showStep();
  }

  function bind() {
    els.micBtn.addEventListener("click", onMicTap);
    if (els.stopBtn) els.stopBtn.addEventListener("click", function () { stopSpeak(); lockAfterAudio(); setStatus("Звук остановлен"); });
    els.textForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var v = els.textInput.value;
      els.textInput.value = "";
      handleInput(v, "text");
    });
    els.soundBtn.addEventListener("click", function () {
      soundOn = !soundOn;
      els.soundBtn.textContent = soundOn ? "🔊" : "🔇";
      els.soundBtn.setAttribute("aria-pressed", String(soundOn));
      if (!soundOn) stopSpeak();
    });
    els.restartBtn.addEventListener("click", restart);
    els.leadBtn.addEventListener("click", onLeadClick);
    [els.leadName, els.leadPhone].forEach(function (i) { if (i) i.addEventListener("input", updateLeadHref); });
    if (els.leadOpen) els.leadOpen.addEventListener("click", function () { openLead(state === "result"); });
    if (els.leadClose) els.leadClose.addEventListener("click", closeLead);
    if (els.leadSheet) els.leadSheet.addEventListener("click", function (e) { if (e.target === els.leadSheet) closeLead(); });
    function startApp() {
      els.overlay.hidden = true;
      els.app.hidden = false;
    }
    var go = function () {
      if (state !== "idle") return;
      startApp();
      showStep(true);
      speak(cfg.greeting || (cfg.steps[0] && cfg.steps[0].question), null, "greet");
    };
    function goQa(ev) {
      if (ev) ev.stopPropagation();
      if (state === "idle") startApp();
      enterQa({ speakIntro: true });
    }
    els.overlay.addEventListener("click", go);
    els.overlay.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
    [els.qaAsk, els.qaAskDock, els.overlayQa, els.sheetQa, els.resultQa].forEach(function (b) {
      if (b) b.addEventListener("click", goQa);
    });
    if (els.qaBack) els.qaBack.addEventListener("click", leaveQa);
  }

  function hook() {
    window.__vn = {
      handleInput: function (t, src) { return handleInput(t, src || "text"); },
      start: function () { if (state === "idle") els.overlay.click(); },
      enterQa: function () { if (state === "idle") { els.overlay.hidden = true; els.app.hidden = false; } enterQa({ speakIntro: true }); },
      leaveQa: leaveQa,
      restart: restart,
      matchScript: function (t) { var m = matchScript(t); return m.item ? { id: m.item.id, q: m.item.q, score: m.score } : null; },
      stopSpeak: function () { stopSpeak(); lockAfterAudio(); },
      startListen: startListen,
      openLead: function () { openLead(state === "result"); },
      closeLead: closeLead,
      state: function () { return state; },
      stepIndex: function () { return stepIndex; },
      question: function () { return els.question ? els.question.textContent : ""; },
      bubble: function () { return els.bubble && !els.bubble.hidden ? { q: els.bubbleQ.textContent, a: els.bubbleA.textContent } : null; },
      speaking: function () { return speaking; },
      listening: function () { return listening; },
      locked: nowLocked,
      leadOpen: function () { return document.body.classList.contains("lead-open"); },
      dockHidden: function () { return !els.dock || els.dock.hidden || document.body.classList.contains("lead-open"); },
      resultOpen: function () { return !!(els.result && !els.result.hidden); },
      price: function () { return els.pkgPrice ? els.pkgPrice.textContent : ""; },
      href: function () { updateLeadHref(); return els.leadBtn ? els.leadBtn.getAttribute("href") : ""; },
      answers: function () { return answers.slice(); },
      speakLog: function () { return speakLog.slice(); },
      lastSpoken: function () { return lastSpoken; },
      ownerNumber: ownerNumber,
      cfg: function () { return cfg; }
    };
  }

  function boot(data) {
    cfg = data || {};
    ph = phrasesOf(cfg);
    if (!cfg.steps || !cfg.steps.length) cfg.steps = [{ id: "s1", question: "Чем можем помочь?", options: [] }];
    cfg.steps = cfg.steps.slice(0, 6);
    applyTheme(cfg.theme);
    document.title = cfg.headline || cfg.brand || document.title;
    els.brandMark.textContent = cfg.emoji || "🎤";
    els.brandName.textContent = cfg.brand || "Сайт нового поколения";
    els.brandTagline.textContent = cfg.tagline || "";
    els.overlayTitle.textContent = cfg.headline || cfg.brand || "Сайт нового поколения";
    els.overlaySub.textContent = cfg.tagline || "";
    if (els.leadText) els.leadText.textContent = cfg.leadText || "";
    updateLeadHref();
    if (!SR) els.micBtn.classList.add("no-sr");
    renderFaq();
    bind();
    hook();
    if (window.speechSynthesis) { pickVoice(); speechSynthesis.onvoiceschanged = pickVoice; }
  }

  function fail(err) {
    document.body.innerHTML = '<main style="padding:24px;font-family:sans-serif;color:#fff;background:#0b1020;min-height:100dvh">' +
      "<h1>Не удалось загрузить сайт</h1><p>Проверьте config.json.</p><pre style='white-space:pre-wrap'>" +
      String(err).replace(/</g, "&lt;") + "</pre></main>";
  }
  function loadManifest() {
    return fetch(withVer("audio/manifest.json"), { cache: "no-cache" })
      .then(function (r) { return r.ok ? r.json() : {}; })
      .then(function (m) { manifest = m || {}; })
      .catch(function () { manifest = {}; });
  }
  function getConfig() {
    return fetch(withVer("config.json"), { cache: "no-cache" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  }
  Promise.all([getConfig(), loadManifest()]).then(function (r) {
    if (!r[0]) throw new Error("Пустая конфигурация");
    boot(r[0]);
  }).catch(fail);
})();
