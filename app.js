/* Голосовой навигатор — чистый JS, без библиотек */
(function () {
  "use strict";

  var PRESETS = [
    { id: "universal", name: "Универсальный шаблон", about: "Каркас под любой бизнес" },
    { id: "vezu", name: "ВЕЗУ", about: "Грузоперевозки по Казахстану" },
    { id: "avtoservis", name: "Автосервис", about: "ТО, ремонт, шины, цена" },
    { id: "psychology", name: "Код счастливой жизни", about: "Сессии, диагностика, обучение, «Лила»" }
  ];

  var STORAGE_EVENTS = "vn_analytics_v1";
  var STORAGE_LEADS = "vn_leads_v1";
  var STORAGE_SOUND = "vn_sound_on";
  var MAX_STEPS = 3;

  var params = new URLSearchParams(location.search);
  var presetId = (params.get("preset") || "universal").toLowerCase();
  if (!PRESETS.some(function (p) { return p.id === presetId; })) presetId = "universal";

  var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  var speechSupported = Boolean(SpeechRecognition);

  var scenario = null;
  var currentNode = null;
  var stepCount = 0;
  var sessionId = uid();
  var recognition = null;
  var listening = false;
  var soundOn = localStorage.getItem(STORAGE_SOUND) !== "0";
  var autoListen = true;
  var failStreak = 0;
  var started = false;

  var els = {
    app: document.getElementById("app"),
    startOverlay: document.getElementById("startOverlay"),
    overlayTitle: document.getElementById("overlayTitle"),
    brandBtn: document.getElementById("brandBtn"),
    brandMark: document.getElementById("brandMark"),
    brandName: document.getElementById("brandName"),
    brandTagline: document.getElementById("brandTagline"),
    soundBtn: document.getElementById("soundBtn"),
    history: document.getElementById("history"),
    stage: document.getElementById("stage"),
    micBtn: document.getElementById("micBtn"),
    status: document.getElementById("status"),
    question: document.getElementById("question"),
    interim: document.getElementById("interim"),
    options: document.getElementById("options"),
    textToggle: document.getElementById("textToggle"),
    textForm: document.getElementById("textForm"),
    textInput: document.getElementById("textInput"),
    solution: document.getElementById("solution"),
    solutionVisual: document.getElementById("solutionVisual"),
    solutionTitle: document.getElementById("solutionTitle"),
    solutionPrice: document.getElementById("solutionPrice"),
    solutionBody: document.getElementById("solutionBody"),
    actions: document.getElementById("actions"),
    restartBtn: document.getElementById("restartBtn"),
    bookSheet: document.getElementById("bookSheet"),
    bookForm: document.getElementById("bookForm"),
    bookLead: document.getElementById("bookLead"),
    bookError: document.getElementById("bookError"),
    presetSheet: document.getElementById("presetSheet"),
    presetList: document.getElementById("presetList"),
    toast: document.getElementById("toast"),
    analyticsPanel: document.getElementById("analyticsPanel"),
    analyticsPre: document.getElementById("analyticsPre")
  };

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function normalize(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/ё/g, "е")
      .replace(/[^a-zа-я0-9\s]/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function applyTheme(theme) {
    if (!theme) return;
    var root = document.documentElement;
    ["bg", "bg-2", "text", "muted", "accent", "accent-2", "card", "card-border"].forEach(function (key) {
      var cssKey = key;
      if (theme[key]) root.style.setProperty("--" + cssKey, theme[key]);
    });
    if (theme.bg) {
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", theme.bg);
    }
  }

  function setState(state) {
    document.body.dataset.state = state || "";
    var map = {
      listening: "Слушаю…",
      speaking: "Говорю…",
      thinking: "Секунду…",
      idle: speechSupported ? "Нажмите микрофон или выберите кнопку" : "Выберите кнопку или введите текст"
    };
    els.status.textContent = map[state] || map.idle;
  }

  function toast(msg) {
    els.toast.hidden = false;
    els.toast.textContent = msg;
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { els.toast.hidden = true; }, 3200);
  }

  /* ---------- Аналитика ---------- */
  function loadStore(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key) || "") || fallback;
    } catch (e) {
      return fallback;
    }
  }

  function saveStore(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* quota / private mode */ }
  }

  function reachGoal(name, params) {
    if (typeof ym !== "function") return;
    var id = window.YM_COUNTER_ID || window.YM_ID;
    try {
      if (id) ym(id, "reachGoal", name, params || {});
    } catch (e) { /* счётчик ещё не готов */ }
  }

  function track(event) {
    var rec = Object.assign({
      t: new Date().toISOString(),
      session: sessionId,
      preset: presetId
    }, event);
    var all = loadStore(STORAGE_EVENTS, []);
    all.push(rec);
    if (all.length > 500) all = all.slice(-500);
    saveStore(STORAGE_EVENTS, all);
    if (event.type === "answer") reachGoal("vn_answer", rec);
    if (event.type === "conversion") reachGoal("vn_" + (event.action || "conversion"), rec);
    if (params.get("analytics") === "1") renderAnalytics();
  }

  function renderAnalytics() {
    els.analyticsPanel.hidden = false;
    var all = loadStore(STORAGE_EVENTS, []).filter(function (e) { return e.preset === presetId; });
    els.analyticsPre.textContent = JSON.stringify(all.slice(-40), null, 2);
  }

  /* ---------- Речь: предзаписанные MP3, TTS только как запас ---------- */
  var player = new Audio();
  player.preload = "auto";
  var audioUnlocked = false;
  var COMMON_AUDIO = {
    not_understood: "audio/common/not_understood.mp3",
    lead_accepted: "audio/common/lead_accepted.mp3"
  };

  function pickRuVoice() {
    var voices = window.speechSynthesis ? speechSynthesis.getVoices() : [];
    var ru = voices.filter(function (v) {
      return /^ru(-|$)/i.test(v.lang) || /russian|русский/i.test(v.name);
    });
    function prefer(re) {
      return ru.find(function (v) { return re.test(v.name); });
    }
    return prefer(/google/i)
      || prefer(/neural/i)
      || prefer(/online/i)
      || prefer(/female|женский|svetlana|milena|irina|oksana/i)
      || ru[0]
      || null;
  }

  function unlockAudio() {
    if (audioUnlocked) return;
    audioUnlocked = true;
    /* Отдельный элемент: не конфликтует с основным плеером приветствия. */
    try {
      var probe = new Audio(COMMON_AUDIO.not_understood);
      probe.muted = true;
      var pr = probe.play();
      if (pr && pr.then) {
        pr.then(function () { probe.pause(); }).catch(function () { /* жест уже разблокирует приветствие */ });
      }
    } catch (e) { /* ignore */ }
  }

  function preloadScenarioAudio() {
    var urls = [COMMON_AUDIO.not_understood, COMMON_AUDIO.lead_accepted];
    if (scenario.greeting && scenario.greeting.audio) urls.push(scenario.greeting.audio);
    Object.keys(scenario.nodes || {}).forEach(function (id) {
      if (scenario.nodes[id].audio) urls.push(scenario.nodes[id].audio);
    });
    urls.forEach(function (url) {
      var a = new Audio();
      a.preload = "auto";
      a.src = url;
    });
  }

  function stopSpeak() {
    player.onended = null;
    player.onerror = null;
    try {
      if (!player.paused) player.pause();
      player.currentTime = 0;
    } catch (e) { /* ignore */ }
    if (window.speechSynthesis) speechSynthesis.cancel();
  }

  function speakTts(text, onend) {
    if (!text || !window.speechSynthesis) {
      setState("idle");
      if (onend) setTimeout(onend, 200);
      return;
    }
    var u = new SpeechSynthesisUtterance(text);
    u.lang = "ru-RU";
    u.rate = 0.95;
    u.pitch = 1;
    var voice = pickRuVoice();
    if (voice) u.voice = voice;
    var done = function () {
      u.onend = u.onerror = null;
      setState("idle");
      if (onend) onend();
      onend = null;
    };
    u.onend = done;
    u.onerror = done;
    setState("speaking");
    speechSynthesis.speak(u);
  }

  function playFile(src, text, onend) {
    stopSpeak();
    var finished = false;
    var done = function (useTts) {
      if (finished) return;
      finished = true;
      player.onended = null;
      player.onerror = null;
      if (useTts) {
        speakTts(text, onend);
        return;
      }
      setState("idle");
      if (onend) onend();
    };
    player.onended = function () { done(false); };
    player.onerror = function () { done(true); };
    try { player.muted = false; } catch (e) { /* ignore */ }
    player.src = src;
    try { player.load(); } catch (e) { /* ignore */ }
    setState("speaking");
    var pr = player.play();
    if (pr && pr.catch) {
      pr.catch(function () { done(true); });
    }
  }

  function speak(text, onend, audioSrc) {
    if (!soundOn || (!text && !audioSrc)) {
      if (onend) setTimeout(onend, 200);
      return;
    }
    if (audioSrc) {
      playFile(audioSrc, text, onend);
      return;
    }
    stopSpeak();
    speakTts(text, onend);
  }

  function stopListen() {
    listening = false;
    if (recognition) {
      try { recognition.onend = null; recognition.stop(); } catch (e) { /* already stopped */ }
    }
    els.interim.hidden = true;
    if (document.body.dataset.state === "listening") setState("idle");
  }

  function startListen() {
    if (!speechSupported || !started) return;
    stopListen();
    stopSpeak();
    recognition = new SpeechRecognition();
    recognition.lang = "ru-RU";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 3;
    var finalText = "";

    recognition.onstart = function () {
      listening = true;
      setState("listening");
      els.interim.hidden = false;
      els.interim.textContent = "Говорите…";
    };
    recognition.onresult = function (ev) {
      var interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var t = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalText += t;
        else interim += t;
      }
      els.interim.hidden = false;
      els.interim.textContent = (finalText || interim || "Говорите…").trim();
    };
    recognition.onerror = function (ev) {
      listening = false;
      if (ev.error === "not-allowed") {
        toast("Нет доступа к микрофону — выберите кнопку или введите текст");
      }
      setState("idle");
    };
    recognition.onend = function () {
      listening = false;
      var text = (finalText || els.interim.textContent || "").trim();
      if (text && text !== "Говорите…") {
        handleUserText(text, "voice");
      } else {
        setState("idle");
        els.interim.hidden = true;
      }
    };
    try { recognition.start(); } catch (e) { setState("idle"); }
  }

  function afterPromptSpoken() {
    if (autoListen && speechSupported && currentNode && currentNode.type !== "solution") {
      startListen();
    }
  }

  /* ---------- Нечёткое сопоставление ---------- */
  function scoreOption(text, option) {
    var n = normalize(text);
    if (!n) return 0;
    var score = 0;
    var keys = (option.keywords || []).concat([option.label, option.id]);
    keys.forEach(function (kw) {
      var k = normalize(kw);
      if (!k) return;
      if (n === k) score += 12 + k.length;
      else if (n.includes(k)) score += 6 + Math.min(k.length, 10);
      else {
        k.split(" ").forEach(function (token) {
          if (token.length >= 3 && n.includes(token)) score += 3 + Math.min(token.length, 6);
        });
      }
    });
    n.split(" ").forEach(function (token) {
      if (token.length < 4) return;
      keys.forEach(function (kw) {
        var k = normalize(kw);
        if (k.includes(token)) score += 2;
      });
    });
    return score;
  }

  function matchOption(text, options) {
    var best = null;
    var bestScore = 0;
    (options || []).forEach(function (opt) {
      var s = scoreOption(text, opt);
      if (s > bestScore) { bestScore = s; best = opt; }
    });
    return bestScore >= 4 ? best : null;
  }

  function handleUserText(text, source) {
    stopListen();
    stopSpeak();
    if (!currentNode || currentNode.type === "solution") return;
    var option = matchOption(text, currentNode.options);
    if (!option) {
      failStreak += 1;
      track({ type: "answer", nodeId: currentNode.id, question: currentNode.question, answer: text, source: source, matched: false });
      if (failStreak >= 2) {
        var fallback = (currentNode.options || []).find(function (o) { return o.id === "other" || o.catchall; });
        if (fallback) {
          toast("Перейду к свободному варианту");
          choose(fallback, text, source);
          return;
        }
      }
      speak("Не расслышала. Выберите кнопку или повторите, пожалуйста.", afterPromptSpoken, COMMON_AUDIO.not_understood);
      return;
    }
    choose(option, text, source);
  }

  function choose(option, rawText, source) {
    failStreak = 0;
    var spoken = rawText || option.label;
    track({
      type: "answer",
      nodeId: currentNode.id,
      question: currentNode.question,
      answer: spoken,
      optionId: option.id,
      source: source || "button",
      matched: true
    });
    pushHistory(currentNode.question, option.label);
    var nextId = option.next;
    var next = nextId && scenario.nodes[nextId];
    if (!next) {
      toast("В сценарии нет следующего шага. Проверьте JSON.");
      return;
    }
    if (next.type === "solution" || stepCount >= MAX_STEPS) {
      showSolution(next.type === "solution" ? next : next);
      return;
    }
    showQuestion(next);
  }

  function pushHistory(question, answer) {
    var item = document.createElement("div");
    item.className = "hist-item";
    item.innerHTML = '<div class="hist-q"></div><div class="hist-a"></div>';
    item.querySelector(".hist-q").textContent = question;
    item.querySelector(".hist-a").textContent = "Вы: " + answer;
    els.history.appendChild(item);
    els.history.scrollTop = els.history.scrollHeight;
  }

  /* ---------- Экран вопроса / решения ---------- */
  function visibleOptions(node) {
    var opts = (node.options || []).slice(0, 4);
    var hasOwn = opts.some(function (o) { return o.own; });
    /* Не больше 4 кнопок: если вариантов меньше четырёх — добавляем «Своё».
       Если уже четыре (включая «Другое»), микрофон и текстовый ввод остаются запасным путём. */
    if (!hasOwn && opts.length < 4) {
      opts = opts.concat([{
        id: "own",
        label: "🎤 Своё",
        own: true,
        keywords: ["свое", "своё", "другой вариант", "сказать свое"]
      }]);
    }
    return opts;
  }

  function showQuestion(node, opts) {
    currentNode = node;
    stepCount += 1;
    els.stage.hidden = false;
    els.solution.hidden = true;
    els.question.textContent = node.question;
    els.interim.hidden = true;
    els.options.innerHTML = "";
    if (!speechSupported) {
      var note = document.createElement("p");
      note.className = "notice";
      note.textContent = "Голос в этом браузере недоступен — выберите кнопку или введите текст.";
      els.options.appendChild(note);
    }
    visibleOptions(node).forEach(function (opt) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "opt" + (opt.own ? " own" : "");
      btn.textContent = opt.label;
      btn.addEventListener("click", function () {
        if (opt.own && !opt.next) {
          if (speechSupported) startListen();
          else {
            els.textForm.hidden = false;
            els.textInput.focus();
            toast("Напишите свой вариант");
          }
          return;
        }
        choose(opt, opt.label, "button");
      });
      els.options.appendChild(btn);
    });
    setState("idle");
    track({ type: "question", nodeId: node.id, question: node.question, step: stepCount });
    var toSpeak = node.speak || node.question;
    if (!(opts && opts.silent)) {
      speak(toSpeak, afterPromptSpoken, node.audio);
    }
  }

  function isPlaceholderContact(value) {
    if (!value) return true;
    return /x{2,}|xxxx|укажите|заглушк/i.test(String(value));
  }

  function contactOrToast(kind, href, label) {
    if (!href || isPlaceholderContact(href) || isPlaceholderContact(label)) {
      toast("Заглушка: укажите настоящий контакт в scenarios/" + presetId + ".json");
      return;
    }
    window.location.href = href;
  }

  function showSolution(node) {
    stopListen();
    currentNode = node;
    stepCount = Math.max(stepCount, 1);
    els.stage.hidden = true;
    els.solution.hidden = false;
    els.solutionVisual.textContent = node.emoji || "✨";
    els.solutionTitle.textContent = node.title || "Готово";
    els.solutionPrice.textContent = node.price || "";
    els.solutionBody.textContent = node.description || "";
    renderActions(node);
    track({ type: "solution", nodeId: node.id, question: node.title });
    speak(node.speak || ("Нашёл! Вот что подходит: " + (node.title || "") + ". Что сделаем сейчас?"), null, node.audio);
  }

  function renderActions(node) {
    var contacts = scenario.contacts || {};
    var wanted = node.actions || ["call", "whatsapp", "telegram", "book", "download"];
    els.actions.innerHTML = "";

    var defs = {
      call: {
        label: "📞 Позвонить: " + (contacts.phoneDisplay || "+7 XXX XXX XX XX"),
        fn: function () { contactOrToast("call", contacts.phoneTel, contacts.phoneDisplay); }
      },
      whatsapp: {
        label: "💬 WhatsApp: " + (contacts.whatsappDisplay || "+7 XXX XXX XX XX"),
        fn: function () { contactOrToast("whatsapp", contacts.whatsappUrl, contacts.whatsappDisplay); }
      },
      telegram: {
        label: "💬 " + (contacts.telegramDisplay || "Написать в Telegram"),
        fn: function () { contactOrToast("telegram", contacts.telegramUrl, contacts.telegramDisplay); }
      },
      book: {
        label: "📅 Записаться",
        fn: function () {
          els.bookLead.textContent = "Два поля — имя и телефон. Свяжемся по заявке «" + (node.title || "") + "».";
          els.bookError.hidden = true;
          els.bookForm.reset();
          els.bookSheet.hidden = false;
        }
      },
      download: {
        label: node.downloadLabel || "📄 Скачать описание",
        fn: function () { downloadSolution(node); }
      }
    };

    wanted.forEach(function (id, index) {
      var def = defs[id];
      if (!def) return;
      var b = document.createElement("button");
      b.type = "button";
      b.className = "btn" + (index === 0 ? " primary" : "");
      b.textContent = def.label;
      b.addEventListener("click", function () {
        track({ type: "conversion", action: id, nodeId: node.id, question: node.title, answer: def.label });
        def.fn();
      });
      els.actions.appendChild(b);
    });
  }

  function downloadSolution(node) {
    var c = scenario.contacts || {};
    var lines = [
      scenario.name || "Голосовой навигатор",
      scenario.tagline || "",
      "",
      node.title || "",
      node.price || "",
      "",
      node.description || "",
      "",
      "Контакты (замените заглушки в JSON перед публикацией):",
      "Телефон: " + (c.phoneDisplay || "+7 XXX XXX XX XX"),
      "WhatsApp: " + (c.whatsappDisplay || "+7 XXX XXX XX XX"),
      "Telegram: " + (c.telegramDisplay || "XXXX")
    ].filter(function (x, i, arr) { return x !== "" || arr[i - 1] !== ""; }).join("\n");
    var blob = new Blob([lines], { type: "text/plain;charset=utf-8" });
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = (node.downloadName || "opisanie") + ".txt";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function restart() {
    stopListen();
    stopSpeak();
    sessionId = uid();
    stepCount = 0;
    failStreak = 0;
    currentNode = null;
    els.history.innerHTML = "";
    els.bookSheet.hidden = true;
    els.textForm.hidden = true;
    var start = scenario.nodes[scenario.startNode];
    if (!start) return;
    if (start.type === "solution") showSolution(start);
    else showQuestion(start);
  }

  /* ---------- Форма записи, пресеты, звук ---------- */
  function bindUi() {
    els.soundBtn.setAttribute("aria-pressed", soundOn ? "true" : "false");
    els.soundBtn.setAttribute("aria-label", soundOn ? "Звук включён" : "Звук выключен");
    els.soundBtn.addEventListener("click", function () {
      soundOn = !soundOn;
      localStorage.setItem(STORAGE_SOUND, soundOn ? "1" : "0");
      els.soundBtn.setAttribute("aria-pressed", soundOn ? "true" : "false");
      els.soundBtn.setAttribute("aria-label", soundOn ? "Звук включён" : "Звук выключен");
      if (!soundOn) stopSpeak();
    });

    els.micBtn.addEventListener("click", function () {
      if (!speechSupported) {
        els.textForm.hidden = false;
        els.textInput.focus();
        toast("Распознавание речи недоступно — введите текст");
        return;
      }
      if (listening) stopListen();
      else startListen();
    });

    els.textToggle.addEventListener("click", function () {
      els.textForm.hidden = !els.textForm.hidden;
      if (!els.textForm.hidden) els.textInput.focus();
    });

    els.textForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var t = els.textInput.value.trim();
      if (!t) return;
      els.textInput.value = "";
      handleUserText(t, "text");
    });

    els.restartBtn.addEventListener("click", restart);

    els.brandBtn.addEventListener("click", function () {
      renderPresets();
      els.presetSheet.hidden = false;
    });

    document.querySelectorAll("[data-close]").forEach(function (el) {
      el.addEventListener("click", function () {
        var which = el.getAttribute("data-close");
        if (which === "book") els.bookSheet.hidden = true;
        if (which === "preset") els.presetSheet.hidden = true;
      });
    });

    els.bookForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = (els.bookForm.elements.name.value || "").trim();
      var phone = (els.bookForm.elements.phone.value || "").trim();
      var digits = phone.replace(/\D/g, "");
      if (name.length < 2) {
        els.bookError.hidden = false;
        els.bookError.textContent = "Укажите имя";
        return;
      }
      if (digits.length < 10) {
        els.bookError.hidden = false;
        els.bookError.textContent = "Укажите телефон полностью";
        return;
      }
      var lead = {
        t: new Date().toISOString(),
        preset: presetId,
        session: sessionId,
        name: name,
        phone: phone,
        topic: currentNode && currentNode.title
      };
      var leads = loadStore(STORAGE_LEADS, []);
      leads.push(lead);
      saveStore(STORAGE_LEADS, leads);
      track({ type: "conversion", action: "book", nodeId: currentNode && currentNode.id, question: currentNode && currentNode.title, answer: name });
      els.bookSheet.hidden = true;
      toast("Заявка сохранена на этом устройстве. Подключите отправку в мессенджер в README.");
      speak("Заявка принята. Мы свяжемся с вами.", null, COMMON_AUDIO.lead_accepted);
    });
  }

  function renderPresets() {
    els.presetList.innerHTML = "";
    PRESETS.forEach(function (p) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "preset-item" + (p.id === presetId ? " active" : "");
      b.innerHTML = "<strong></strong><span></span>";
      b.querySelector("strong").textContent = p.name;
      b.querySelector("span").textContent = p.about + "  ·  ?preset=" + p.id;
      b.addEventListener("click", function () {
        var url = new URL(location.href);
        url.searchParams.set("preset", p.id);
        location.href = url.toString();
      });
      els.presetList.appendChild(b);
    });
  }

  function applyBrand() {
    els.brandName.textContent = scenario.logoText || scenario.name || "Навигатор";
    els.brandTagline.textContent = scenario.tagline || "";
    els.brandMark.textContent = scenario.logoEmoji || "🎤";
    els.overlayTitle.textContent = scenario.name || "Голосовой навигатор";
    document.title = (scenario.name || "Голосовой навигатор") + " — Голосовой навигатор";
  }

  function onFirstTap() {
    if (started) return;
    started = true;
    els.startOverlay.hidden = true;
    els.app.hidden = false;
    if (window.speechSynthesis) speechSynthesis.getVoices();
    var greeting = (scenario.greeting && scenario.greeting.text) ||
      "Здравствуйте! Я помогу найти то, что вам нужно, за несколько секунд. Скажите голосом или выберите: что вас интересует?";
    var start = scenario.nodes[scenario.startNode];
    if (!start) {
      toast("В сценарии не найден стартовый шаг");
      return;
    }
    unlockAudio();
    showQuestion(start, { silent: true });
    speak(greeting, afterPromptSpoken, scenario.greeting && scenario.greeting.audio);
  }

  function boot(data) {
    scenario = data;
    applyTheme(data.theme);
    applyBrand();
    bindUi();
    if (params.get("analytics") === "1") renderAnalytics();
    preloadScenarioAudio();
    if (window.speechSynthesis) {
      speechSynthesis.getVoices();
      speechSynthesis.onvoiceschanged = function () { pickRuVoice(); };
    }
    els.startOverlay.addEventListener("click", onFirstTap);
    els.startOverlay.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onFirstTap(); }
    });
  }

  fetch("scenarios/" + presetId + ".json", { cache: "no-cache" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(boot)
    .catch(function (err) {
      document.body.innerHTML = '<main style="padding:24px;font-family:sans-serif;color:#fff;background:#0b1020;min-height:100dvh">' +
        "<h1>Не удалось загрузить сценарий</h1><p>Откройте сайт через веб-сервер, не как файл. Пресет: " +
        presetId + ".</p><pre>" + String(err) + "</pre></main>";
    });
})();
