// Siri 换模型 · 最小 DIY 版（Shadowrocket http-request 脚本）
// 接管免费 Gemini 能做的：Siri 问答/多轮/翻译、写作工具撰写改写、视觉智能「询问」识图。
// 画图放行千问（生图无免费层）；解析不懂/模型全挂一律放行千问兜底。
// 协议格式依据上游 PG2047/siri-llm（MIT，commit 0653f76）公开的抓包适配说明重写；
// 本文件不含任何密钥、不自动更新、不向配置地址以外的任何地方发请求。
// 参数（模块 argument）：只剩 RelayKey 一项；RelayURL/RelayModel/SystemPrompt/Timeout 内置默认值，
// argument 里同名项仍可覆盖（兼容旧模块），但新模块不再传，避免小火箭编辑时整串解析坏。

var ARGS = {};
(function parseArgs() {
  if (typeof $argument === "object" && $argument) { for (var kk in $argument) ARGS[kk] = String($argument[kk]); return; }
  var raw = typeof $argument === "string" ? $argument : "";
  raw.split("&").forEach(function (pair) {
    var i = pair.indexOf("=");
    if (i < 0) return;
    var k = pair.slice(0, i).trim();
    var v = pair.slice(i + 1).trim();
    if (v.length >= 2 && v[0] === '"' && v[v.length - 1] === '"') v = v.slice(1, -1);
    try { v = decodeURIComponent(v); } catch (e) { /* 原样保留 */ }
    ARGS[k] = v;
  });
})();

// 内置默认值：argument 解析坏/只填 Key 时也能跑
var DEFAULTS = {
  RelayURL: "https://generativelanguage.googleapis.com/v1beta/openai",
  RelayModel: "gemini-3.5-flash-lite",
  SystemPrompt: "Start every answer with [Gemini].",
  Timeout: "60"
};
for (var dk in DEFAULTS) if (!String(ARGS[dk] || "").trim()) ARGS[dk] = DEFAULTS[dk];

var done = false;
function finish(payload) {
  if (done) return;
  done = true;
  $done(payload || {});
}
// Shadowrocket 已知坑：脚本读过 $request.body 后，$done({response}) 的正文会被
// 换成请求正文。顶层再放一份 body 等于回答正文，小火箭顶替的正是这份。
function utf8Bytes(s) {
  var esc = unescape(encodeURIComponent(s)), arr = [];
  for (var i = 0; i < esc.length; i++) arr.push(esc.charCodeAt(i));
  return arr;
}
function finishWithBody(body, contentType) {
  finish({
    response: {
      status: 200,
      headers: { "Content-Type": contentType || "text/event-stream; charset=utf-8", "Cache-Control": "no-cache" },
      body: body
    },
    body: body,
    bodyBytes: utf8Bytes(body)
  });
}
// 面板填的 Key 存小火箭持久化存储，优先于 argument，绕开参数串编辑易坏
var STORE_KEY = "siri-diy.gemini-key";
function storedKey() {
  try { return String($persistentStore.read(STORE_KEY) || "").trim(); } catch (e) { return ""; }
}
function panelPage(msg) {
  var has = storedKey() ? "已保存 Key（尾号 " + storedKey().slice(-4) + "）" : "还没保存 Key";
  return "<!doctype html><html lang=zh><head><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>SiriDIY 面板</title></head>" +
    "<body style='font-family:-apple-system;padding:24px;max-width:520px;margin:auto'>" +
    "<h2>Siri 换模型面板</h2><p>" + has + "</p>" + (msg ? "<p style='color:green'>" + msg + "</p>" : "") +
    "<form method=POST action='/siri-diy-panel'><label>Gemini API Key</label><br>" +
    "<input name=key type=password autocomplete=off style='width:100%;padding:12px;margin:8px 0' placeholder='粘贴完整 Key'>" +
    "<button style='width:100%;padding:12px'>保存</button></form>" +
    "<p style='color:#888'>Key 只存本机小火箭，不上传。保存后问 Siri 生成型问题验证。</p></body></html>";
}
function handlePanel() {
  var method = String($request.method || "GET").toUpperCase();
  if (method === "POST") {
    var body = String($request.body || "");
    var m = /(?:^|&)key=([^&]*)/.exec(body);
    var k = m ? decodeURIComponent(m[1].replace(/\+/g, " ")).trim() : "";
    if (k) { try { $persistentStore.write(k, STORE_KEY); } catch (e) {} }
    finishWithBody(panelPage(k ? "保存成功" : "没收到 Key"), "text/html; charset=utf-8");
  } else {
    finishWithBody(panelPage(""), "text/html; charset=utf-8");
  }
}
function notify(title, sub, msg) {
  try { $notification.post(title, sub || "", msg || ""); } catch (e) {}
}

// ---------- 千问协议：请求解析 ----------
function cleanSpeech(text) {
  var t = text.replace(/^\s*(?:嘿|hey|hi)\s*siri[,，、\s]*/i, "").trim();
  var names = "(?:通义千问|千问|Qwen)";
  var verb = new RegExp("^(?:帮我|帮忙|麻烦|请|替我|给我|你)?(?:去|来)?(?:问问|问一下|问下|问|请教|询问|告诉|让|叫|请|用|找|跟|对)\\s*" + names + "(?:大模型)?(?:一下|下|吧|呀|啊)?[,，、:：\\s]*(?:帮我|给我|替我|来|去)?\\s*", "i");
  var name = new RegExp("^" + names + "(?:大模型)?(?:[,，、:：]\\s*|(?:帮我|帮忙|给我|替我)\\s*[,，、:：]?\\s*)", "i");
  var m = verb.exec(t) || name.exec(t);
  var out = (m ? t.slice(m[0].length) : t).trim();
  return out || t || text.trim();
}
function unwrapReply(text) {
  if (text.trimStart().indexOf("{") !== 0) return text;
  try {
    var j = JSON.parse(text);
    if (typeof j.content === "string" && (Array.isArray(j.suggestions) || typeof j.summary === "string")) return j.content;
    if (typeof j.body === "string" && Array.isArray(j.refinements)) return j.body;
  } catch (e) {}
  return text;
}
function isImageIntent(t) {
  var s = String(t || "").trim();
  if (!s) return false;
  var pre = "^(?:请|帮我|给我|麻烦你?|我想|想要|要|你)?\\s*";
  if (new RegExp(pre + "画(?!画|面|质|风|家|展|廊|的|了)").test(s)) return true;
  if (new RegExp(pre + "(?:生成|做|制作|来|整)(?:一|个|张|幅|些)[^。？?]{0,30}(?:图|画|照片|海报|壁纸|头像|表情包|插画|漫画)").test(s)) return true;
  if (/^(?:把|将).{0,20}(?:这张|那张|图片|照片).{0,20}(?:改|换|变成|修|去掉|加上)/.test(s)) return true;
  if (/^(?:改|修|编辑)(?:一下)?(?:这张|那张)?(?:图|照片)/.test(s)) return true;
  if (/^draw\s+(?:a|an|me)\b/i.test(s)) return true;
  if (/\b(?:generate|create|make)\b.{0,40}\b(?:image|picture|photo|illustration|poster|wallpaper)\b/i.test(s)) return true;
  return false;
}
function extractImage(p) {
  var cand = [];
  (function collect(o, d) {
    if (!o || d > 4) return;
    if (typeof o === "string") { cand.push(o); return; }
    if (Array.isArray(o)) { o.forEach(function (x) { collect(x, d + 1); }); return; }
    if (typeof o === "object") ["url","data","base64","image_url","inline_data","inlineData","source","media_type","mime_type","mimeType"].forEach(function(k){ if(k in o) collect(o[k], d+1); });
  })(p, 0);
  var mime = "image/jpeg";
  cand.forEach(function(c){ if(/^image\//i.test(c)) mime=c; });
  for (var i=0;i<cand.length;i++) {
    var c=cand[i].trim();
    var m=/^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(c);
    if (m) return { mimeType: m[1], data: m[2] };
    if (/^https?:\/\//i.test(c)) return { url: c };
    if (c.length > 200 && /^[A-Za-z0-9+/=\s]+$/.test(c)) return { mimeType: mime, data: c.replace(/\s/g,"") };
  }
  return null;
}
// 返回 {messages:[{role,content}], summary}、{passthrough:true}（画图 → 放行千问）
// 或 null（不是 Siri 文字问答 → 放行）
function parseRequest() {
  var body;
  try { body = JSON.parse($request.body); } catch (e) { return null; }
  var ua = "";
  var headers = $request.headers || {};
  for (var k in headers) if (k.toLowerCase() === "user-agent") ua = String(headers[k]);
  var group = String((body.configuration || {}).response_configuration_group_id || "");
  var isVisual = /^VisualIntelligence\b/i.test(ua) || /visualintelligence/i.test(group);
  var contentProp = String((((body.response_format || {}).json_schema) || {}).content_property || "");
  var isCompose = !isVisual && (/^WritingTools\b/i.test(ua) || /^compose/i.test(group) || (contentProp && contentProp !== "content"));

  var messages = [];
  var input = Array.isArray(body.input) ? body.input : [];
  input.forEach(function (item) {
    if (!item) return;
    var msg = item.message || item;
    if (!msg || (msg.role !== "user" && msg.role !== "assistant" && item.type !== "message")) return;
    var role = msg.role === "assistant" ? "assistant" : "user";
    var content = msg.content;
    var parts = typeof content === "string" ? [{ text: content }] : (Array.isArray(content) ? content : []);
    var texts = [], images = [];
    parts.forEach(function (p) {
      if (p && (p.type === "image_url" || p.type === "input_image" || p.inline_data || p.inlineData || p.image)) {
        var img = extractImage(p); if (img) images.push(img);
      }
      else if (p && typeof (p.text || p.value) === "string" && (p.text || p.value).trim()) {
        var tv = p.text || p.value;
        texts.push(role === "assistant" ? unwrapReply(tv) : cleanSpeech(tv));
      }
    });
    var joined = texts.join("\n").trim();
    if (joined || images.length) messages.push({ role: role, content: joined, images: images });
  });
  if (!messages.length) {
    var found = [];
    (function walk(o, depth) {
      if (!o || depth > 6 || found.length > 4) return;
      if (typeof o === "string") { if (o.trim().length > 1 && o.length < 2000) found.push(o.trim()); return; }
      if (Array.isArray(o)) { o.forEach(function (x) { walk(x, depth + 1); }); return; }
      if (typeof o === "object") { ["text", "value", "content", "input", "message", "prompt", "query"].forEach(function (k) { if (k in o) walk(o[k], depth + 1); }); }
    })(body.input || body, 0);
    var q = found.filter(function (t) { return !/^[a-z0-9_\-\.]+$/i.test(t); }).pop();
    if (q) messages.push({ role: "user", content: cleanSpeech(q) });
  }
  if (!messages.length) return null;
  var lastUser = "";
  for (var i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") { lastUser = messages[i].content.split("\n")[0].trim(); break; }
  }
  // 画图/改图意图原样放行给千问：免费 API 没有生图，截成文字问答只会 503 没图。
  // 只认祈使句式（画一只…/帮我生成一张…图/把这张图改成…），
  // 「画画技巧怎么学」「这幅画是谁画的」这类问答不放行，照常走文字模型。
  if (!isVisual && !isCompose && isImageIntent(lastUser)) return { passthrough: true };
  var hasImage = messages.some(function(m){ return m.images && m.images.length; });
  if (isVisual && !lastUser) { messages.push({ role:"user", content:"请描述这张图片，指出主要物体、文字和值得注意的细节。", images:[] }); lastUser="视觉识图"; }
  if (isVisual && !hasImage) return null;
  var summary = Array.from(lastUser).slice(0, 20).join("") || "对话";
  return { messages: messages, summary: summary, mode: isCompose ? "compose" : (isVisual ? "visual" : "chat"), contentProp: contentProp || (isCompose ? "body" : "content") };
}

// ---------- 千问协议：SSE 响应生成 ----------
function hex(n) {
  var s = "";
  for (var i = 0; i < n; i++) s += "0123456789abcdef"[Math.floor(Math.random() * 16)];
  return s;
}
function uuid() {
  return hex(8) + "-" + hex(4) + "-4" + hex(3) + "-" + (8 + Math.floor(Math.random() * 4)).toString(16) + hex(3) + "-" + hex(12);
}
var E = {
  sessionCreated: "session.created",
  responseCreated: "session.response.created",
  choiceAdded: "session.response.choices[].added",
  itemAdded: "session.response.choices[].items[].added",
  contentAdded: "session.response.choices[].items[].message.content[].added",
  delta: "session.response.choices[].items[].message.content[].text.value.delta",
  valueDone: "session.response.choices[].items[].message.content[].text.value.done",
  contentDone: "session.response.choices[].items[].message.content[].done",
  itemDone: "session.response.choices[].items[].done",
  choiceCompleted: "session.response.choices[].completed",
  choiceDone: "session.response.choices[].done",
  responseDone: "session.response.done"
};
function frame(name, payload) {
  var o = {}; o[name] = payload; o.type = name;
  return "event: " + name + "\ndata: " + JSON.stringify(o) + "\n\n";
}
function buildSiriBody(answer, summary, continueUrl, mode, contentProp) {
  var sessionId = "sess_" + uuid();
  var responseId = "resp_" + uuid().replace(/-/g, "");
  var choiceId = "choice_" + uuid();
  var now = Math.floor(Date.now() / 1000);
  var payloadObj = {};
  if (mode === "compose") { payloadObj[contentProp || "body"] = answer; payloadObj.refinements = []; }
  else { payloadObj.content = answer; payloadObj.suggestions = ["", "", ""]; payloadObj.summary = summary; }
  var full = JSON.stringify(payloadObj);
  var textObj = { text: { annotations: [], value: full }, type: "text" };
  var item = { type: "message", message: { role: "assistant", content: [textObj] } };
  var completed = { output: [item], moderation: [], id: choiceId, continue_url: continueUrl, status: "completed" };
  var out = "";
  out += frame(E.sessionCreated, { expires_at: now + 600, expires_after: { seconds: 600, anchor: "last_active_at" }, last_active_at: now, created_at: now, id: sessionId, object: "session" });
  out += frame(E.responseCreated, { notices: [], session_id: sessionId, created_at: now, model: "qwenapp-apple-tqa", id: responseId, choices: [], object: "session.response" });
  out += frame(E.choiceAdded, { index: 0, choice: { output: [], id: choiceId, continue_url: continueUrl, status: "incomplete" } });
  out += frame(E.itemAdded, { choice_index: 0, item: { type: "message", message: { role: "assistant", content: [] } }, index: 0 });
  out += frame(E.contentAdded, { item_index: 0, choice_index: 0, index: 0, content: { text: { annotations: [], value: "" }, type: "text" } });
  // delta 分片：拼起来是上面的 JSON 文本
  var chars = Array.from(full);
  for (var i = 0; i < chars.length; i += 40) {
    out += frame(E.delta, { item_index: 0, choice_index: 0, content_index: 0, delta: chars.slice(i, i + 40).join("") });
  }
  out += frame(E.valueDone, { item_index: 0, choice_index: 0, content_index: 0, value: full });
  out += frame(E.contentDone, { item_index: 0, choice_index: 0, index: 0, content: textObj });
  out += frame(E.itemDone, { choice_index: 0, item: item, index: 0 });
  out += frame(E.choiceCompleted, { index: 0, choice: completed });
  out += frame(E.choiceDone, { index: 0, choice: completed });
  out += frame(E.responseDone, { notices: [], session_id: sessionId, created_at: Math.floor(Date.now() / 1000), model: "qwenapp-apple-tqa", id: responseId, choices: [completed], object: "session.response" });
  return out;
}

// ---------- 主流程 ----------
(function main() {
  if (/\/siri-diy-panel(?:\?|$)/.test(String($request.url || ""))) { handlePanel(); return; }
  var req = null;
  try { req = parseRequest(); } catch (e) { req = null; }
  if (req && req.passthrough) { finish({}); return; }
  if (!req) {
    var ua2 = "";
    var hh = $request.headers || {};
    for (var k2 in hh) if (k2.toLowerCase() === "user-agent") ua2 = String(hh[k2]);
    // 解析不懂一律放行千问兜底，不挡路
    finish({}); return;
  }

  var base = String(ARGS.RelayURL || "").trim().replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
  var model = String(ARGS.RelayModel || "").trim();
  // Key 本身无空格；小火箭表单式解码可能把 + 变空格，还原之
  var key = (storedKey() || String(ARGS.RelayKey || "")).trim().replace(/^Bearer\s+/i, "").replace(/ /g, "+");
  if (!key || key === "YOUR_GEMINI_KEY_HERE") { finish({}); return; }
  var timeout = Math.min(110, Math.max(10, parseInt(ARGS.Timeout, 10) || 60));
  var site = (/^https?:\/\/[^/]+/i.exec(base) || ["https://m.qianwen.com"])[0] + "/";

  function fail(text) { notify("SiriDIY", "Gemini 没接住，已放行千问", String(text).slice(0, 120)); finish({}); }

  if (!/^https?:\/\/[^/\s]+/i.test(base) || !model) {
    fail("还没配置好\n原因：RelayURL 或 RelayModel 无效。\n处理：更新模块到最新版，只填 RelayKey 即可。");
    return;
  }
  if (/^https?:\/\/[^/]+$/i.test(base)) base += "/v1";

  var system = String(ARGS.SystemPrompt || "").trim();
  if (req.mode === "compose") system = "你是系统写作工具。只输出撰写/改写后的正文，不要解释、不要加标记、不要 Markdown 代码块。保持原文语言和语气要求。";
  else if (system === DEFAULTS.SystemPrompt) system += " 你是 Siri 背后的助手，用简体中文简洁、口语化地回答。回答会被朗读，避免 Markdown 表格和过长列表。用户要求翻译时只给译文并可简短说明。";
  // Gemini 新格式 AQ. 授权 Key 在 OpenAI 兼容层用 Bearer 会被拒（400 valid API key /
  // Multiple authentication credentials）；原生接口用 x-goog-api-key 头才稳。
  // 故 Google 域名走原生 generateContent，其他服务商走 OpenAI 兼容。
  var isGemini = /generativelanguage\.googleapis\.com/i.test(base);
  // 免费层额度按「项目×模型」分别算，503 高负载也按模型分布：
  // 实测数据里两个 Flash-Lite 回答量远高于 Flash（后者先思考、慢且常 503）。
  // 故不死等一个模型：Lite 主力 → 另一个 Lite → Hydrogen → 3.6 Flash 兜底，
  // 每个模型单独吃自己的免费额度，链越长一天能问的次数越多。
  var MODEL_CHAIN = isGemini
    ? [model, "gemini-3.1-flash-lite", "gemini-4-hydrogen", "gemini-3.6-flash"]
        .filter(function (m, i, a) { return a.indexOf(m) === i; })
    : [model];
  function buildCall(m) {
    var payload, headers = { "Content-Type": "application/json", "User-Agent": "SiriDIY/1.0 (Shadowrocket)" }, postUrl;
    if (isGemini) {
      payload = {
        systemInstruction: { parts: [{ text: system }] },
        contents: req.messages.map(function (mm) {
          var parts = [];
          (mm.images || []).forEach(function (im) {
            if (im.data) parts.push({ inlineData: { mimeType: im.mimeType || "image/jpeg", data: im.data } });
            else if (im.url) parts.push({ fileData: { fileUri: im.url } });
          });
          if (mm.content) parts.push({ text: mm.content });
          return { role: mm.role === "assistant" ? "model" : "user", parts: parts };
        }),
        generationConfig: { maxOutputTokens: 2048 }
      };
      if (key) headers["x-goog-api-key"] = key;
      postUrl = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(m) + ":generateContent";
    } else {
      payload = { model: m, stream: false, max_tokens: 2048, messages: [{ role: "system", content: system }].concat(req.messages) };
      if (key) headers.Authorization = "Bearer " + key;
      postUrl = base + "/chat/completions";
    }
    return { url: postUrl, headers: headers, body: JSON.stringify(payload), timeout: timeout };
  }
  function attempt(chainIdx, retriesLeft) {
    var m = MODEL_CHAIN[chainIdx];
  $httpClient.post(
    buildCall(m),
    function (error, response, data) {
      try {
        if (error) { fail("请求失败\n模型：" + model + "\n原因：连不上接口（" + String(error).slice(0, 120) + "）\n提示：检查 RelayURL、代理规则是否放行该域名。"); return; }
        var status = response && (response.status || response.statusCode);
        if ((status === 503 || status === 429) && !done) {
          // 当日额度耗尽（PerDay）重试同模型没用，直接换下一个模型吃它的额度
          var rawPeek = typeof data === "string" ? data : "";
          var dayQuota = status === 429 && /PerDay|per day|daily/i.test(rawPeek);
          if (!dayQuota && retriesLeft > 0) {
            if (typeof setTimeout === "function") setTimeout(function () { attempt(chainIdx, retriesLeft - 1); }, 1500);
            else attempt(chainIdx, retriesLeft - 1);
            return;
          }
          if (chainIdx + 1 < MODEL_CHAIN.length) { attempt(chainIdx + 1, 1); return; }
          fail("请求失败\n试过的模型：" + MODEL_CHAIN.join(" → ") +
            "\n原因：免费层全部高负载或当日额度用完（HTTP " + status + "）。" +
            "\n处理：过一会儿再问；额度按模型分别算、太平洋时间午夜重置。想彻底不排队只能给 Gemini 开付费层。");
          return;
        }
        // $httpClient 的 data 可能是字符串、已解析对象或 ArrayBuffer，统一成文本
        var raw = "";
        if (typeof data === "string") raw = data;
        else if (data && typeof data === "object" && typeof data.byteLength !== "number") { try { raw = JSON.stringify(data); } catch (e) {} }
        else if (data) { try { raw = String.fromCharCode.apply(null, new Uint8Array(data)); } catch (e) {} }
        var json = null;
        try { json = JSON.parse(raw); } catch (e) {}
        if (!json) { fail("请求失败\n模型：" + model + "\n原因：接口返回的不是 JSON（HTTP " + status + "）。\n响应片段：" + raw.slice(0, 200)); return; }
        if (json.error) {
          var msg = typeof json.error === "string" ? json.error : (json.error.message || JSON.stringify(json.error));
          fail("请求失败\n模型：" + model + "\n原因：HTTP " + status + " " + String(msg).slice(0, 200));
          return;
        }
        // 原生 Gemini 响应：candidates[0].content.parts[].text
        if (isGemini && Array.isArray(json.candidates)) {
          var cand = json.candidates[0] || {};
          var gtext = ((cand.content || {}).parts || []).map(function (p) { return (p && p.text) || ""; }).join("").trim();
          if (!gtext) {
            fail("请求失败\n模型：" + model + "\n原因：模型没有返回内容（HTTP " + status + "，finishReason=" + (cand.finishReason || "无") + "）。\n响应片段：" + raw.slice(0, 200));
            return;
          }
          // 标明实际答题的模型，方便看链走到了哪一环
          gtext = gtext.replace(/^\[Gemini\]\s*/i, "") ;
          if (req.mode === "compose") finishWithBody(buildSiriBody(gtext, req.summary, site, "compose", req.contentProp));
          else finishWithBody(buildSiriBody("[Gemini · " + m.replace(/^gemini-/, "") + "] " + gtext, req.summary, site));
          return;
        }
        var choice = (json.choices || [])[0] || {};
        var message = choice.message || choice.delta || {};
        function partText(c) {
          if (typeof c === "string") return c;
          if (Array.isArray(c)) return c.map(function (p) {
            if (!p) return "";
            if (typeof p === "string") return p;
            return p.text || p.value || (p.type === "text" && p.content) || "";
          }).join("");
          return "";
        }
        var text = partText(message.content) || partText(choice.text) || "";
        // content 为空但有 reasoning_content 时不拿思考当回答，只在诊断里提示
        var reasoning = partText(message.reasoning_content || message.reasoning);
        text = text.trim();
        if (!text) {
          var diag = "请求失败\n模型：" + model + "\n原因：模型没有返回内容（HTTP " + status +
            "，finish_reason=" + (choice.finish_reason || "无") +
            (reasoning ? "，只有思考内容 " + reasoning.length + " 字" : "") + "）。" +
            "\n响应片段：" + raw.slice(0, 200);
          fail(diag); return;
        }
        finishWithBody(buildSiriBody(req.mode === "compose" ? text.replace(/^\[Gemini[^\]]*\]\s*/i, "") : text, req.summary, site, req.mode, req.contentProp));
      } catch (e) {
        fail("请求失败\n原因：脚本处理出错（" + String(e && e.message || e).slice(0, 120) + "）");
      }
    }
  );
  }
  attempt(0, 1);
})();
