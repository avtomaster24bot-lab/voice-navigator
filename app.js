/* Сайт нового поколения — чистый JS, без библиотек */
(function () {
  "use strict";

  var PRESETS = [
    { id: "sales", name: "Сайт нового поколения", about: "Продающий шаблон: понимает клиента с полуслова", file: "config.json" },
    { id: "vezu", name: "ВЕЗУ (черновик)", about: "Пример-витрина, дорабатывается отдельно" },
    { id: "avtoservis", name: "Автосервис (черновик)", about: "Старый пример сценария" },
    { id: "psychology", name: "Код счастливой жизни (черновик)", about: "Старый пример сценария" },
    { id: "universal", name: "Старый универсальный каркас", about: "Черновик предыдущей версии" }
  ];

  var STORAGE_EVENTS = "vn_analytics_v1";
  var STORAGE_LEADS = "vn_leads_v1";
  var STORAGE_SOUND = "vn_sound_on";

  var params = new URLSearchParams(location.search);
  var presetId = (params.get("config") || params.get("preset") || "sales").toLowerCase();
  if (!PRESETS.some(function (p) { return p.id === presetId; })) presetId = "sales";

  function configUrl() {
    var meta = PRESETS.find(function (p) { return p.id === presetId; });
    if (meta && meta.file) return meta.file;
    return "scenarios/" + presetId + ".json";
  }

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
  var answers = [];
  var chosenPackage = null;

  var els = {
    app: document.getElementById("app"),
    startOverlay: document.getElementById("startOverlay"),
    overlayTitle: document.getElementById("overlayTitle"),
    overlaySub: document.getElementById("overlaySub"),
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
    solutionNext: document.getElementById("solutionNext"),
    leadBox: document.getElementById("leadBox"),
    leadForm: document.getElementById("leadForm"),
    leadKicker: document.getElementById("leadKicker"),
    leadTitle: document.getElementById("leadTitle"),
    leadText: document.getElementById("leadText"),
    leadName: document.getElementById("leadName"),
    leadPhone: document.getElementById("leadPhone"),
    leadError: document.getElementById("leadError"),
    leadSubmit: document.getElementById("leadSubmit"),
    bookSheet: document.getElementById("bookSheet"),
    bookForm: document.getElementById("bookForm"),
    bookLead: document.getElementById("bookLead"),
    bookError: document.getElementById("bookError"),
    presetSheet: document.getElementById("presetSheet"),
    presetList: document.getElementById("presetList"),
    toast: document.getElementById("toast"),
    analyticsPanel: document.getElementById("analyticsPanel"),
    analyticsPre: document.getElementById("analyticsPre"),
    scriptBar: document.getElementById("scriptBar"),
    scriptBarLabel: document.getElementById("scriptBarLabel"),
    scriptChips: document.getElementById("scriptChips"),
    scriptPanel: document.getElementById("scriptPanel"),
    scriptQ: document.getElementById("scriptQ"),
    scriptA: document.getElementById("scriptA"),
    scriptDismiss: document.getElementById("scriptDismiss"),
    scriptAskForm: document.getElementById("scriptAskForm"),
    scriptAsk: document.getElementById("scriptAsk")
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
    lead_accepted: "audio/common/lead_accepted.mp3",
    lead_prompt: "audio/common/lead_prompt.mp3",
    whatsapp_open: "audio/common/whatsapp_open.mp3"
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
    var urls = [COMMON_AUDIO.not_understood, COMMON_AUDIO.lead_accepted, COMMON_AUDIO.lead_prompt, COMMON_AUDIO.whatsapp_open];
    if (scenario.greeting && scenario.greeting.audio) urls.push(scenario.greeting.audio);
    if (scenario.lead && scenario.lead.audio) urls.push(scenario.lead.audio);
    Object.keys(scenario.nodes || {}).forEach(function (id) {
      if (scenario.nodes[id].audio) urls.push(scenario.nodes[id].audio);
    });
    Object.keys(scenario.packages || {}).forEach(function (id) {
      if (scenario.packages[id].audio) urls.push(scenario.packages[id].audio);
    });
    if (scenario.scripts && scenario.scripts.bridge && scenario.scripts.bridge.audio) {
      urls.push(scenario.scripts.bridge.audio);
    }
    ((scenario.scripts && scenario.scripts.items) || []).forEach(function (item) {
      if (item.audio) urls.push(item.audio);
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
      if (onend === false) return;
      clearTimeout(safety);
      u.onend = u.onerror = null;
      setState("idle");
      var cb = onend;
      onend = false;
      if (cb) cb();
    };
    var safety = setTimeout(done, Math.min(14000, 90 * text.length + 1200));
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
    var safety = setTimeout(function () { done(false); }, 20000);
    var inner = done;
    done = function (useTts) {
      clearTimeout(safety);
      inner(useTts);
    };
    var pr = player.play();
    if (pr && pr.catch) {
      pr.catch(function () { done(true); });
    }
  }

  function speak(text, onend, audioSrc) {
    stopListen();
    lockVoice(60000);
    var wrap = function () {
      lockVoice(1000);
      if (onend) onend();
    };
    if (!soundOn || (!text && !audioSrc)) {
      setTimeout(wrap, 200);
      return;
    }
    if (audioSrc) {
      playFile(audioSrc, text, wrap);
      return;
    }
    stopSpeak();
    speakTts(text, wrap);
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
    if (Date.now() < voiceLockUntil) return;
    if (document.body.dataset.state === "speaking") return;
    if (els.scriptPanel && !els.scriptPanel.hidden) return;
    stopListen();
    var seq = ++recognitionSeq;
    recognition = new SpeechRecognition();
    recognition.lang = "ru-RU";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 3;
    var finalText = "";
    var handled = false;

    recognition.onstart = function () {
      if (seq !== recognitionSeq) return;
      listening = true;
      setState("listening");
      els.interim.hidden = false;
      els.interim.textContent = "Говорите…";
    };
    recognition.onresult = function (ev) {
      if (seq !== recognitionSeq) return;
      var interim = "";
      for (var i = ev.resultIndex; i < ev.results.length; i++) {
        var t = ev.results[i][0].transcript;
        if (ev.results[i].isFinal) finalText += t + " ";
        else interim += t;
      }
      els.interim.hidden = false;
      els.interim.textContent = (finalText || interim || "Говорите…").trim();
    };
    recognition.onerror = function (ev) {
      if (seq !== recognitionSeq) return;
      listening = false;
      if (ev.error === "not-allowed") {
        toast("Нет доступа к микрофону — выберите кнопку или введите текст");
      }
      setState("idle");
    };
    recognition.onend = function () {
      if (seq !== recognitionSeq) return;
      listening = false;
      if (handled) return;
      if (Date.now() < voiceLockUntil || document.body.dataset.state === "speaking") {
        setState("idle");
        els.interim.hidden = true;
        return;
      }
      var text = (finalText || els.interim.textContent || "").trim();
      if (text && text !== "Говорите…") {
        handled = true;
        handleUserText(text, "voice");
      } else {
        setState("idle");
        els.interim.hidden = true;
      }
    };
    try { recognition.start(); } catch (e) { setState("idle"); }
  }

  function afterPromptSpoken() {
    if (!autoListen || !speechSupported || !currentNode) return;
    if (Date.now() < voiceLockUntil) return;
    if (els.scriptPanel && !els.scriptPanel.hidden) return;
    if (currentNode.type === "solution" || currentNode.type === "lead" || (els.leadBox && !els.leadBox.hidden)) return;
    startListen();
  }

  /* ---------- Нечёткое сопоставление: корни, части слов, синонимы ---------- */
  var SYN_GROUPS = [
    ["сайт", "сайта", "сайту", "страниц", "лендинг", "витрин", "вебсайт"],
    ["голос", "голосовой", "озвучк", "речь", "речевой", "микрофон", "сказать"],
    ["заявк", "лид", "клиент", "заказ", "звонк", "обращен", "конверси"],
    ["нет", "нету", "отсутствует", "нема", "без"],
    ["есть", "имеется", "уже стоит", "действующ", "текущ"],
    ["новый", "с нуля", "создать", "сделать", "запустить", "построить"],
    ["заменить", "переделать", "обновить", "редизайн", "устарел"],
    ["срочно", "скорее", "быстр", "сейчас", "вчера", "немедленно", "оперативн"],
    ["месяц", "ближайш", "скоро", "планово"],
    ["изучаю", "думаю", "пока", "позже", "варианты", "узнать", "посмотреть"],
    ["услуг", "сервис", "мастер", "ремонт"],
    ["магазин", "товар", "продаж", "торговл", "каталог"],
    ["запись", "запис", "клиник", "обучен", "курс", "приём", "прием"],
    ["понятн", "ясно", "объясн", "донести"],
    ["бюджет", "цена", "стоимост", "прайс"]
  ];

  var STEM_ENDINGS = [
    "вшись", "вшись", "ться", "тся", "иями", "ями", "ами", "ого", "его", "ому", "ему",
    "ыми", "ими", "ешь", "ете", "ишь", "ите", "ить", "ать", "ять", "овать",
    "ой", "ий", "ый", "ая", "ое", "ые", "ие", "ам", "ям", "ов", "ев", "ей",
    "ом", "ем", "ах", "ях", "ую", "ью", "ла", "ли", "ло", "ет", "ут", "ют",
    "ся", "сь", "ть"
  ];

  function stem(word) {
    var w = normalize(word);
    if (w.length < 4) return w;
    for (var i = 0; i < STEM_ENDINGS.length; i++) {
      var end = STEM_ENDINGS[i];
      if (w.length - end.length >= 3 && w.slice(-end.length) === end) return w.slice(0, -end.length);
    }
    return w;
  }

  function expandSynonyms(token) {
    var out = [token, stem(token)];
    SYN_GROUPS.forEach(function (group) {
      var hit = group.some(function (g) {
        return token === g || token.indexOf(g) === 0 || g.indexOf(token) === 0 && token.length >= 3;
      });
      if (hit) Array.prototype.push.apply(out, group);
    });
    return out;
  }

  function tokenAffinity(a, b) {
    if (!a || !b) return 0;
    if (a === b) return 8;
    var sa = stem(a);
    var sb = stem(b);
    if (sa && sa === sb && sa.length >= 3) return 7;
    if (a.length >= 3 && b.indexOf(a) !== -1) return 6;
    if (b.length >= 3 && a.indexOf(b) !== -1) return 5;
    /* Нельзя матчить однобуквенные куски: «груз» содержит «у» из «как у вас устроено». */
    if (sa.length >= 4 && sb.length >= 4 && (sb.indexOf(sa) !== -1 || sa.indexOf(sb) !== -1)) return 5;
    var n = Math.min(a.length, b.length);
    if (n >= 4) {
      var i = 0;
      while (i < n && a.charAt(i) === b.charAt(i)) i++;
      if (i >= 4 && i >= n * 0.65) return 4;
    }
    return 0;
  }

  function scoreOption(text, option) {
    var n = normalize(text);
    if (!n) return 0;
    var spoken = [];
    n.split(" ").forEach(function (tok) {
      expandSynonyms(tok).forEach(function (x) { if (spoken.indexOf(x) === -1) spoken.push(x); });
    });
    var keys = (option.keywords || []).concat([option.label, option.id]);
    var score = 0;
    keys.forEach(function (kw) {
      var k = normalize(kw);
      if (!k) return;
      if (n === k) score += 14 + k.length;
      else if (n.indexOf(k) !== -1) score += 8 + Math.min(k.length, 10);
      k.split(" ").forEach(function (ktok) {
        var forms = expandSynonyms(ktok);
        spoken.forEach(function (st) {
          forms.forEach(function (f) { score += tokenAffinity(st, f); });
        });
      });
    });
    return score;
  }

  function matchOption(text, options) {
    var best = null;
    var bestScore = 0;
    (options || []).forEach(function (opt) {
      if (opt.own && !opt.next) return;
      var s = scoreOption(text, opt);
      if (s > bestScore) { bestScore = s; best = opt; }
    });
    return bestScore >= 5 ? best : null;
  }

  function scriptItems() {
    return (scenario && scenario.scripts && scenario.scripts.items) || [];
  }

  function scriptAsOption(item) {
    return {
      id: item.id,
      label: item.chip || item.question || item.id,
      keywords: (item.keywords || []).concat([item.chip, item.question, item.id])
    };
  }

  var SCRIPT_INTENT = /(?:сколько|стоим|цен[аеуыу]|бюджет|прайс|почем|почём|тариф|как\s+(?:это\s+)?работа|как\s+устроен|как\s+долго|\bсрок|когда\s+(?:будет\s+)?готов|дорого|дорог[аои]|подума|чем\s+лучш|чем\s+отлич|чем\s+обычн|подойд[её]|на\s+телефон|мобильн|смартфон|что\s+нужно\s+от|что\s+требуется|что\s+от\s+меня|не\s+хоч[еу]т?\s+говор|без\s+голоса|голосом\s+не)/i;

  function hasScriptIntent(text) {
    return SCRIPT_INTENT.test(normalize(text)) || SCRIPT_INTENT.test(text);
  }

  function wholeKeywordHit(text, keywords) {
    var tokens = normalize(text).split(" ").filter(function (t) { return t.length >= 3; });
    if (!tokens.length) return false;
    var stemsT = tokens.map(stem);
    var stop = { "как": 1, "это": 1, "для": 1, "или": 1, "что": 1, "чем": 1, "вас": 1, "ваш": 1, "мне": 1, "мой": 1, "моя": 1 };
    var i, j, kt, sk;
    for (i = 0; i < (keywords || []).length; i++) {
      var kwn = normalize(keywords[i]);
      if (!kwn) continue;
      if (kwn.length >= 6 && normalize(text).indexOf(kwn) !== -1) return true;
      var parts = kwn.split(" ").filter(function (t) { return t.length >= 3 && !stop[t]; });
      for (j = 0; j < parts.length; j++) {
        kt = parts[j];
        sk = stem(kt);
        if (sk.length < 4 && kt.length < 4) continue;
        for (var t = 0; t < tokens.length; t++) {
          if (tokens[t] === kt || (sk.length >= 4 && stemsT[t] === sk)) return true;
          if (sk.length >= 4 && (tokens[t].indexOf(sk) === 0 || (stemsT[t].length >= 4 && sk.indexOf(stemsT[t]) === 0))) return true;
        }
      }
    }
    return false;
  }

  function matchScript(text) {
    var items = scriptItems();
    if (!items.length) return null;
    var intent = hasScriptIntent(text);
    var best = null;
    var bestScore = 0;
    items.forEach(function (item) {
      if (!wholeKeywordHit(text, (item.keywords || []).concat([item.chip, item.question]))) return;
      var s = scoreOption(text, scriptAsOption(item));
      if (s > bestScore) { bestScore = s; best = item; }
    });
    if (!best || bestScore < 12) return null;
    if (!intent) return null;
    best._score = bestScore;
    return best;
  }

  function isPlausibleFunnelAnswer(option, optionScore, text) {
    if (!option) return false;
    if (optionScore >= 12) return true;
    if (optionScore >= 5 && !hasScriptIntent(text)) return true;
    return false;
  }

  function isFreeTextStep(node) {
    return !!(node && (node.acceptUnmatched || node.id === "niche"));
  }

  function sharedNext(node) {
    var nexts = [];
    ((node && node.options) || []).forEach(function (o) {
      if (o.next && nexts.indexOf(o.next) === -1) nexts.push(o.next);
    });
    return nexts.length === 1 ? nexts[0] : "";
  }

  function closeScriptPanel() {
    if (els.scriptPanel) els.scriptPanel.hidden = true;
    if (els.scriptChips) {
      Array.prototype.forEach.call(els.scriptChips.querySelectorAll(".script-chip"), function (c) {
        c.classList.remove("active");
      });
    }
  }

  var lastScriptId = "";
  var lastScriptAt = 0;
  var voiceLockUntil = 0;
  var lastHeard = { text: "", at: 0 };
  var recognitionSeq = 0;

  function lockVoice(ms) {
    voiceLockUntil = Date.now() + (ms || 1000);
  }

  function isDuplicateHeard(text) {
    var n = normalize(text);
    if (!n) return true;
    var now = Date.now();
    if (n === lastHeard.text && now - lastHeard.at < 2500) return true;
    lastHeard = { text: n, at: now };
    return false;
  }

  function resumeAfterScript() {
    closeScriptPanel();
    setState("idle");
    lockVoice(1500);
    /* Не включать микрофон автоматически: на Android он слышит эхо своей озвучки. */
  }

  function showScriptAnswer(item, source) {
    if (!item) return;
    if (source === "voice" && item.id === lastScriptId && Date.now() - lastScriptAt < 8000) {
      return;
    }
    lastScriptId = item.id;
    lastScriptAt = Date.now();
    stopListen();
    lockVoice(60000);
    failStreak = 0;
    track({
      type: "script",
      nodeId: item.id,
      question: item.question || item.chip,
      answer: item.id,
      source: source || "chip"
    });
    if (els.scriptPanel) {
      els.scriptQ.textContent = item.question || item.chip || "";
      els.scriptA.textContent = item.answer || item.speak || "";
      els.scriptPanel.hidden = false;
    }
    if (els.scriptChips) {
      Array.prototype.forEach.call(els.scriptChips.querySelectorAll(".script-chip"), function (c) {
        c.classList.toggle("active", c.getAttribute("data-id") === item.id);
      });
    }
    var bridge = (scenario.scripts && scenario.scripts.bridge) || {};
    var afterAnswer = function () {
      if (bridge.speak || bridge.audio) {
        speak(bridge.speak || "", resumeAfterScript, bridge.audio);
      } else {
        resumeAfterScript();
      }
    };
    speak(item.speak || item.answer, afterAnswer, item.audio);
  }

  function renderScriptBar() {
    if (!els.scriptBar || !els.scriptChips) return;
    var items = scriptItems();
    if (!items.length) {
      els.scriptBar.hidden = true;
      return;
    }
    if (els.scriptBarLabel && scenario.scripts.label) {
      els.scriptBarLabel.textContent = scenario.scripts.label;
    }
    els.scriptChips.innerHTML = "";
    items.forEach(function (item) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "script-chip";
      b.setAttribute("data-id", item.id);
      b.setAttribute("role", "listitem");
      b.textContent = item.chip || item.question;
      b.addEventListener("click", function () { showScriptAnswer(item, "chip"); });
      els.scriptChips.appendChild(b);
    });
    els.scriptBar.hidden = false;
  }

  function handleUserText(text, source) {
    stopListen();
    if (source === "voice" && document.body.dataset.state === "speaking") return;
    if (source === "voice" && isDuplicateHeard(text)) return;
    if (source !== "chip") stopSpeak();
    if (!currentNode) return;
    var script = matchScript(text);
    var option = (currentNode.type === "solution") ? null : matchOption(text, currentNode.options);
    var optionScore = option ? scoreOption(text, option) : 0;
    var funnelOk = isPlausibleFunnelAnswer(option, optionScore, text);
    var after = (script && (funnelOk || isFreeTextStep(currentNode))) ? function () { showScriptAnswer(script, source); } : null;

    /* И воронка, и вопрос из скрипта в одной фразе: «изучаю варианты, а какой бюджет». */
    if (funnelOk && script) {
      choose(option, text, source, after, { echo: source !== "button" && isFreeTextStep(currentNode) });
      return;
    }
    if (script && !funnelOk) {
      showScriptAnswer(script, source);
      return;
    }
    if (currentNode.type === "solution") return;
    if (option) {
      choose(option, text, source, null, { echo: source !== "button" && isFreeTextStep(currentNode) });
      return;
    }
    if (isFreeTextStep(currentNode)) {
      var nxt = sharedNext(currentNode);
      if (nxt) {
        failStreak = 0;
        choose({ id: "own_text", label: text, tags: ["other_niche", "services"], next: nxt }, text, source, after, { echo: true });
        return;
      }
    }
    failStreak += 1;
    track({ type: "answer", nodeId: currentNode.id, question: currentNode.question, answer: text, source: source, matched: false });
    if (failStreak >= 2) {
      var fallback = (currentNode.options || []).find(function (o) { return o.id === "other" || o.catchall; });
      if (fallback) {
        choose(fallback, text, source, after, { echo: true });
        return;
      }
      var nxt2 = sharedNext(currentNode);
      if (nxt2) {
        choose({ id: "own_text", label: text, tags: [], next: nxt2 }, text, source, after, { echo: true });
        return;
      }
    }
    speak("Не расслышала. Выберите кнопку или повторите, пожалуйста.", afterPromptSpoken, COMMON_AUDIO.not_understood);
  }

  function recordAnswer(option, spoken, source) {
    answers.push({
      nodeId: currentNode.id,
      question: currentNode.question,
      answer: spoken,
      optionId: option.id,
      label: option.label,
      tags: option.tags || []
    });
    track({
      type: "answer",
      nodeId: currentNode.id,
      question: currentNode.question,
      answer: spoken,
      optionId: option.id,
      source: source || "button",
      matched: true
    });
    pushHistory(currentNode.question, option.label === spoken ? option.label : spoken);
  }

  function collectedTags() {
    var tags = [];
    answers.forEach(function (a) {
      (a.tags || []).forEach(function (t) { tags.push(t); });
    });
    return tags;
  }

  function pickPackage() {
    var tags = collectedTags();
    var pkgs = scenario.packages || {};
    var ids = Object.keys(pkgs);
    if (!ids.length) return null;
    var best = null;
    var bestScore = -1;
    ids.forEach(function (id) {
      var p = pkgs[id];
      var requireAny = p.requireAny || [];
      if (requireAny.length && !requireAny.some(function (t) { return tags.indexOf(t) !== -1; })) return;
      var requireAll = p.requireAll || [];
      if (requireAll.some(function (t) { return tags.indexOf(t) === -1; })) return;
      var score = 0;
      (p.tags || []).forEach(function (t) { if (tags.indexOf(t) !== -1) score += 2; });
      score += (p.priority || 0);
      if (score > bestScore) { bestScore = score; best = p; }
    });
    if (best && bestScore > 0) return best;
    return pkgs[scenario.defaultPackage] || pkgs[ids[0]];
  }

  function goAfterChoice(option, then) {
    var nextId = option.next;
    if (nextId === "package" || nextId === "__package__") {
      var pkg = pickPackage();
      if (!pkg) {
        toast("Не удалось подобрать формат. Позвоните нам — разберёмся.");
        return;
      }
      showSolution(pkg);
      if (then) then();
      return;
    }
    var next = nextId && (scenario.nodes[nextId] || (scenario.packages && scenario.packages[nextId]));
    if (!next) {
      toast("Не удалось перейти дальше. Попробуйте ещё раз или выберите кнопку.");
      return;
    }
    if (next.type === "solution" || next.price || (scenario.packages && scenario.packages[nextId])) {
      showSolution(next);
      if (then) then();
      return;
    }
    showQuestion(next);
    if (then) then();
  }

  function choose(option, rawText, source, then, opts) {
    failStreak = 0;
    var spoken = rawText || option.label;
    recordAnswer(option, spoken, source);
    var go = function () { goAfterChoice(option, then); };
    if (opts && opts.echo && spoken) {
      var phrase = String(spoken).replace(/[.?!…]+$/g, "").trim();
      speak("Поняла, " + phrase + ".", go);
      return;
    }
    go();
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

  function isPlaceholderPrice(v) {
    return !v || /PRICE_|OWNER_|XXXX|укажите|заглушк/i.test(String(v));
  }

  function displayPrice(v) {
    return isPlaceholderPrice(v) ? "Цену назовём при звонке" : String(v);
  }

  function visitorText(s) {
    if (!s) return "";
    return String(s)
      .replace(/PRICE_[A-Z0-9_]+/g, "")
      .replace(/укажите в config\.json[^.?!]*/gi, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function showSolution(node) {
    stopListen();
    currentNode = node;
    chosenPackage = node;
    stepCount = Math.max(stepCount, 1);
    els.stage.hidden = true;
    els.solution.hidden = false;
    els.solutionVisual.textContent = node.emoji || "✨";
    els.solutionTitle.textContent = node.title || "Готово";
    els.solutionPrice.textContent = displayPrice(node.price);
    els.solutionBody.textContent = visitorText(node.description || "");
    var hasLead = Boolean(scenario.lead);
    if (els.solutionNext) {
      els.solutionNext.hidden = hasLead;
      els.solutionNext.textContent = "Что сделать сейчас?";
    }
    if (hasLead) {
      els.actions.innerHTML = "";
      setupLeadBox(node);
    } else {
      if (els.leadBox) els.leadBox.hidden = true;
      renderActions(node);
    }
    track({ type: "solution", nodeId: node.id, question: node.title });
    var leadSpeak = hasLead && scenario.lead.speak;
    var toSpeak = node.speak || leadSpeak || ("Нашёл! Вот что подходит: " + (node.title || "") + ". Что сделаем сейчас?");
    speak(toSpeak, null, node.audio || (hasLead && scenario.lead.audio) || null);
  }

  function setupLeadBox(node) {
    var lead = scenario.lead;
    els.leadBox.hidden = false;
    els.leadKicker.textContent = lead.kicker || "С вами свяжутся";
    els.leadTitle.textContent = lead.title || "Оставьте номер WhatsApp";
    els.leadText.textContent = lead.text || "";
    if (els.leadSubmit) {
      els.leadSubmit.textContent = lead.button || "Написать в WhatsApp";
      refreshLeadHref();
    }
    if (els.leadName) {
      els.leadName.value = "";
      els.leadName.placeholder = lead.namePlaceholder || "Как к вам обращаться";
    }
    if (els.leadPhone) {
      els.leadPhone.value = "";
      els.leadPhone.placeholder = lead.phonePlaceholder || "+7 ___ ___ __ __";
    }
    if (els.leadError) els.leadError.hidden = true;
  }

  function ownerWhatsAppDigits() {
    var raw = String((scenario && scenario.ownerWhatsApp) || "").trim();
    if (!raw || /owner_whatsapp|xxxx|укажите|заглушк/i.test(raw)) return "";
    var digits = raw.replace(/\D/g, "");
    if (digits.length === 11 && digits.charAt(0) === "8") digits = "7" + digits.slice(1);
    if (digits.length < 10 || digits.length > 15) return "";
    return digits;
  }

  function formatAnswersForMessage() {
    return answers.map(function (a) {
      return "— " + a.question + " " + a.answer;
    }).join("\n");
  }

  function fillTemplate(tpl, map) {
    return String(tpl || "").replace(/\{\{\s*(\w+)\s*\}\}/g, function (_, key) {
      return map[key] != null ? String(map[key]) : "";
    });
  }

  function buildLeadMessage(name, phone) {
    var lead = scenario.lead || {};
    var pkg = chosenPackage || {};
    return fillTemplate(lead.messageTemplate || "Заявка.\n{{name}} {{phone}}\n{{answers}}\n{{package}}", {
      brand: scenario.brand || scenario.headline || scenario.logoText || "",
      name: name,
      phone: phone,
      answers: formatAnswersForMessage(),
      package: pkg.title || "",
      price: displayPrice(pkg.price)
    }).trim();
  }

  function whatsappHref(name, phone) {
    var message = buildLeadMessage(name || "", phone || "");
    var digits = ownerWhatsAppDigits();
    if (!digits) {
      console.warn("ownerWhatsApp в config.json ещё не задан (сейчас заглушка OWNER_WHATSAPP). Открываю https://wa.me/?text=… — человек сам выберет контакт.");
      return "https://wa.me/?text=" + encodeURIComponent(message);
    }
    return "https://wa.me/" + digits + "?text=" + encodeURIComponent(message);
  }

  function refreshLeadHref() {
    if (!els.leadSubmit) return;
    var name = els.leadName ? els.leadName.value : "";
    var phone = els.leadPhone ? els.leadPhone.value : "";
    els.leadSubmit.setAttribute("href", whatsappHref(name, phone));
    els.leadSubmit.setAttribute("target", "_self");
  }

  function persistLead(name, phone) {
    var lead = {
      t: new Date().toISOString(),
      preset: presetId,
      session: sessionId,
      name: name,
      phone: phone,
      answers: answers,
      package: chosenPackage && chosenPackage.id,
      packageTitle: chosenPackage && chosenPackage.title
    };
    var leads = loadStore(STORAGE_LEADS, []);
    leads.push(lead);
    saveStore(STORAGE_LEADS, leads);
    track({ type: "conversion", action: "whatsapp_lead", nodeId: chosenPackage && chosenPackage.id, question: chosenPackage && chosenPackage.title, answer: phone });
  }

  function openOwnerWhatsApp(name, phone) {
    window.location.href = whatsappHref(name, phone);
    return true;
  }

  function submitLead(name, phone) {
    persistLead(name, phone);
    if (els.leadSubmit) els.leadSubmit.setAttribute("href", whatsappHref(name, phone));
    openOwnerWhatsApp(name, phone);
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
      scenario.brand || scenario.headline || scenario.name || "Сайт нового поколения",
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
    answers = [];
    chosenPackage = null;
    currentNode = null;
    els.history.innerHTML = "";
    if (els.bookSheet) els.bookSheet.hidden = true;
    if (els.leadBox) els.leadBox.hidden = true;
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

    if (els.scriptDismiss) {
      els.scriptDismiss.addEventListener("click", function () {
        stopSpeak();
        resumeAfterScript();
      });
    }
    if (els.scriptAskForm) {
      els.scriptAskForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var t = (els.scriptAsk.value || "").trim();
        if (!t) return;
        els.scriptAsk.value = "";
        handleUserText(t, "text");
      });
    }

    function readLeadFields() {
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
    if (els.leadName) els.leadName.addEventListener("input", refreshLeadHref);
    if (els.leadPhone) els.leadPhone.addEventListener("input", refreshLeadHref);
    if (els.leadForm) {
      els.leadForm.addEventListener("submit", function (e) {
        e.preventDefault();
        var v = readLeadFields();
        if (!v) return;
        submitLead(v.name, v.phone);
      });
    }
    if (els.leadSubmit) {
      els.leadSubmit.addEventListener("click", function (e) {
        var v = readLeadFields();
        if (!v) {
          e.preventDefault();
          return;
        }
        persistLead(v.name, v.phone);
        els.leadSubmit.setAttribute("href", whatsappHref(v.name, v.phone));
        els.leadSubmit.setAttribute("target", "_self");
      });
    }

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
        if (p.id === "sales") {
          url.searchParams.delete("preset");
          url.searchParams.delete("config");
        } else {
          url.searchParams.set("preset", p.id);
          url.searchParams.delete("config");
        }
        location.href = url.toString();
      });
      els.presetList.appendChild(b);
    });
  }

  function applyBrand() {
    var brand = scenario.headline || scenario.brand || scenario.logoText || scenario.name || "Сайт нового поколения";
    var sub = scenario.subtitle || scenario.tagline || "";
    els.brandName.textContent = scenario.logoText || scenario.brand || brand;
    els.brandTagline.textContent = scenario.tagline || scenario.subtitle || "";
    els.brandMark.textContent = scenario.logoEmoji || "🎤";
    els.overlayTitle.textContent = brand;
    if (els.overlaySub) els.overlaySub.textContent = sub;
    document.title = brand;
    var desc = document.querySelector('meta[name="description"]');
    if (desc && sub) desc.setAttribute("content", brand + " — " + sub);
  }

  function onFirstTap() {
    if (started) return;
    started = true;
    els.startOverlay.hidden = true;
    els.app.hidden = false;
    if (window.speechSynthesis) speechSynthesis.getVoices();
    var greeting = (scenario.greeting && scenario.greeting.text) ||
      "Здравствуйте! Это сайт, который понимает любого клиента с полуслова. Скажите голосом или выберите: чем вы занимаетесь?";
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
    renderScriptBar();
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
    window.__vn = {
      handleUserText: function (t, src) { return handleUserText(t, src || "voice"); },
      start: function () { if (!started) onFirstTap(); },
      question: function () { return els.question ? els.question.textContent : ""; },
      scriptOpen: function () { return !!(els.scriptPanel && !els.scriptPanel.hidden); },
      scriptQ: function () { return els.scriptQ ? els.scriptQ.textContent : ""; },
      solutionOpen: function () { return !!(els.solution && !els.solution.hidden); },
      solutionTitle: function () { return els.solutionTitle ? els.solutionTitle.textContent : ""; },
      price: function () { return els.solutionPrice ? els.solutionPrice.textContent : ""; },
      description: function () { return els.solutionBody ? els.solutionBody.textContent : ""; },
      leadOpen: function () { return !!(els.leadBox && !els.leadBox.hidden); },
      leadHref: function () { return els.leadSubmit ? els.leadSubmit.getAttribute("href") : ""; },
      answers: function () { return answers.slice(); },
      listening: function () { return listening; },
      state: function () { return document.body.dataset.state || ""; },
      nodeId: function () { return currentNode && currentNode.id; },
      dismissScript: function () { stopSpeak(); resumeAfterScript(); },
      restart: restart,
      matchScript: function (t) { var m = matchScript(t); return m ? { id: m.id, question: m.question, score: m._score } : null; }
    };
  }

  fetch(configUrl(), { cache: "no-cache" })
    .then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(boot)
    .catch(function (err) {
      document.body.innerHTML = '<main style="padding:24px;font-family:sans-serif;color:#fff;background:#0b1020;min-height:100dvh">' +
        "<h1>Не удалось загрузить конфигурацию</h1><p>Откройте сайт через веб-сервер, не как файл. Конфиг: " +
        presetId + ".</p><pre>" + String(err) + "</pre></main>";
    });
})();
