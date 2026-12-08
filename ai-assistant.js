/* Trợ lý ảnh dùng chung (Claude Haiku qua Supabase Edge Function "gg-assistant").
   Mỗi trang đăng ký 1 "bộ nối" trước khi dùng:
   window.AI_HOST = { app:'gg1'|'thayfam', pass(), ctx(), plan(change) → {ok,on,title,desc,why,run:async()=>…}, after?() }
   Trợ lý chỉ ĐỀ XUẤT; việc ghi do plan().run() làm khi DNC bấm Áp dụng. */
(function () {
  var URL_AI = 'https://pxkwjxmrlucpoehpjbja.supabase.co/functions/v1/gg-assistant';
  var css = '[x-cloak]{display:none!important}' +
    '.aiw{--aiacc:var(--acc,#1a73e8);--aisoft:var(--soft,#f8fafc);--ailine:var(--line,#e5e7eb);--aicard:var(--card,#fff);--aiink:var(--ink,#111827);color:var(--aiink);font:14px/1.45 "Plus Jakarta Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}' +
    '.aiw *{box-sizing:border-box}' +
    '.aiw .ai-fab{position:fixed;right:16px;bottom:16px;z-index:9990;border:0;border-radius:999px;background:var(--aiacc);color:#fff;font:inherit;font-weight:700;padding:12px 18px;box-shadow:0 6px 20px rgba(0,0,0,.25);cursor:pointer}' +
    '.aiw .ai-panel{position:fixed;right:16px;bottom:16px;z-index:9991;width:410px;max-width:calc(100vw - 20px);height:min(80vh,680px);display:flex;flex-direction:column;background:var(--aicard);border:1px solid var(--ailine);border-radius:18px;box-shadow:0 12px 40px rgba(0,0,0,.28);overflow:hidden}' +
    '@media (max-width:560px){.aiw .ai-panel{right:0;bottom:0;width:100vw;max-width:100vw;height:88vh;border-radius:18px 18px 0 0}}' +
    '.aiw .ai-h{display:flex;align-items:center;gap:8px;padding:10px 14px;border-bottom:1px solid var(--ailine);font-weight:800}' +
    '.aiw .ai-log{flex:1;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px;background:var(--aisoft)}' +
    '.aiw .ai-m{max-width:92%;padding:8px 11px;border-radius:14px;word-break:break-word}' +
    '.aiw .ai-m>span:first-of-type{white-space:pre-wrap}' +
    '.aiw .ai-m.me{align-self:flex-end;background:var(--aiacc);color:#fff;border-bottom-right-radius:4px}' +
    '.aiw .ai-m.bot{align-self:flex-start;background:var(--aicard);border:1px solid var(--ailine);border-bottom-left-radius:4px}' +
    '.aiw .ai-m img{display:block;max-width:100%;max-height:180px;border-radius:8px;margin-bottom:6px}' +
    '.aiw .ai-chip{border:1px solid var(--aiacc);background:transparent;color:var(--aiacc);border-radius:999px;padding:4px 11px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer;margin:4px 6px 0 0}' +
    '.aiw .ai-chg{display:flex;gap:8px;align-items:flex-start;padding:7px 9px;border:1px solid var(--ailine);border-radius:10px;background:var(--aisoft);margin-top:6px;font-size:13px}' +
    '.aiw .ai-chg.bad{opacity:.55}' +
    '.aiw .ai-in{display:flex;gap:6px;align-items:center;padding:10px;border-top:1px solid var(--ailine)}' +
    '.aiw .ai-in input[type=text]{flex:1;min-width:0;border:1px solid var(--ailine);background:var(--aicard);color:inherit;border-radius:8px;padding:8px 10px;font:inherit}' +
    '.aiw .ai-b{border:1px solid var(--ailine);background:var(--aicard);color:inherit;border-radius:8px;padding:7px 12px;font:inherit;font-weight:600;cursor:pointer}' +
    '.aiw .ai-b.pri{background:var(--aiacc);border-color:var(--aiacc);color:#fff}.aiw .ai-b:disabled{opacity:.5;cursor:default}' +
    '.aiw .ai-x{border:0;background:transparent;color:inherit;opacity:.6;cursor:pointer;font-size:15px;padding:3px 6px}' +
    '.aiw .ai-prev{display:flex;gap:8px;align-items:center;padding:6px 10px 0;font-size:12.5px}.aiw .ai-prev img{height:40px;border-radius:6px}';
  var html =
    '<div class="aiw" x-data="aiPanel()" x-init="init()">' +
    '<button class="ai-fab" x-show="ready && !open" x-cloak @click="open = true">🤖 Trợ lý</button>' +
    '<div class="ai-panel" x-show="open" x-cloak @paste="paste($event)">' +
    ' <div class="ai-h"><span style="flex:1">🤖 Trợ lý <span x-text="host() ? host().app.toUpperCase() : \'\'"></span></span><button class="ai-x" @click="reset()" title="Cuộc mới">↺</button><button class="ai-x" @click="open = false" title="Đóng">✕</button></div>' +
    ' <div class="ai-log" id="ai-log">' +
    '  <div class="ai-m bot" x-show="!log.length"><span>Chụp ảnh (màn hình Google One, chat Zalo mua/bán, biên lai…) rồi gửi. Mình đọc, đối chiếu dữ liệu đang có, đề xuất điền ghi chú và hỏi lại chỗ còn thiếu như HSD. Bạn bấm Áp dụng thì mới ghi.</span></div>' +
    '  <template x-for="(m, mi) in log" :key="mi"><div class="ai-m" :class="m.who">' +
    '   <img x-show="m.img" :src="m.img"><span x-text="m.text"></span>' +
    '   <template x-for="(q, qi) in (m.questions || [])" :key="qi"><div style="margin-top:8px"><b x-text="q.q"></b><div><template x-for="o in (q.options || [])" :key="o"><button class="ai-chip" :disabled="busy" @click="send(q.q + \': \' + o)" x-text="o"></button></template></div></div></template>' +
    '   <template x-for="(c, ci) in (m.changes || [])" :key="ci"><label class="ai-chg" :class="!c.ok && \'bad\'"><input type="checkbox" x-model="c.on" :disabled="!c.ok || c.done"><span><b x-text="c.title"></b><br><span x-text="c.desc"></span><span x-show="c.why" style="opacity:.6"><br><i x-text="c.why"></i></span><span x-show="c.done" style="color:#047857"><br>✓ Đã làm</span></span></label></template>' +
    '   <button class="ai-b pri" style="margin-top:8px;padding:5px 12px" x-show="(m.changes || []).some(c => c.ok && !c.done)" :disabled="applying || !m.changes.some(c => c.on && !c.done)" @click="apply(m)" x-text="applying ? \'Đang làm…\' : \'Áp dụng (\' + m.changes.filter(c => c.on && !c.done).length + \')\'"></button>' +
    '  </div></template>' +
    '  <div class="ai-m bot" x-show="busy" style="opacity:.6">Đang đọc…</div>' +
    ' </div>' +
    ' <div class="ai-prev" x-show="img"><img :src="img"><button class="ai-x" @click="img = \'\'">✕ bỏ ảnh</button></div>' +
    ' <div class="ai-in"><label class="ai-b" style="cursor:pointer">📷<input type="file" accept="image/*" hidden @change="pick($event)"></label>' +
    '  <input type="text" x-model="text" placeholder="Nhắn hoặc dán ảnh…" @keydown.enter="send()"><button class="ai-b pri" @click="send()" :disabled="busy || (!text.trim() && !img)">Gửi</button></div>' +
    '</div></div>';

  function panel() {
    return {
      open: false, ready: false, msgs: [], log: [], text: '', img: '', busy: false, applying: false,
      init() { var t = setInterval(function () { if (window.AI_HOST) { this.ready = true; clearInterval(t); } }.bind(this), 400); },
      host() { return window.AI_HOST || null; },
      reset() { this.msgs = []; this.log = []; this.text = ''; this.img = ''; },
      scroll() { this.$nextTick(function () { var el = document.getElementById('ai-log'); if (el) el.scrollTop = el.scrollHeight; }); },
      pick(e) { var f = e.target.files && e.target.files[0]; e.target.value = ''; if (f) this.image(f); },
      paste(e) { var it = Array.prototype.slice.call((e.clipboardData && e.clipboardData.items) || []).find(function (x) { return x.type.indexOf('image/') === 0; }); if (it) { e.preventDefault(); this.image(it.getAsFile()); } },
      image(file) {
        var self = this, url = URL.createObjectURL(file), im = new Image();
        im.onload = function () { var k = Math.min(1, 1400 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); self.img = c.toDataURL('image/jpeg', 0.82); URL.revokeObjectURL(url); };
        im.onerror = function () { self.log.push({ who: 'bot', text: '⚠️ Không đọc được ảnh' }); };
        im.src = url;
      },
      async send(txt) {
        var h = this.host(); if (!h) return;
        var text = String(txt != null ? txt : this.text).trim(), img = txt != null ? '' : this.img;
        if (this.busy || (!text && !img)) return;
        var content = [];
        if (img) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.split(',')[1] } });
        content.push({ type: 'text', text: text || '(chỉ gửi ảnh — hãy đọc và đề xuất)' });
        this.msgs.push({ role: 'user', content: content }); this.log.push({ who: 'me', text: text, img: img }); this.text = ''; this.img = ''; this.busy = true; this.scroll();
        var keep = 3, send = this.msgs.slice().reverse().map(function (m) {
          if (m.role !== 'user') return m;
          if (m.content.some(function (x) { return x.type === 'image'; }) && keep-- <= 0) return { role: 'user', content: m.content.filter(function (x) { return x.type === 'text'; }).concat([{ type: 'text', text: '[ảnh đã gửi trước đó]' }]) };
          return m;
        }).reverse();
        try {
          var r = await fetch(URL_AI, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: h.app, pass: h.pass(), messages: send, ctx: h.ctx() }) }).then(function (x) { return x.json(); });
          if (!r.ok) throw new Error(r.error || 'Trợ lý lỗi');
          var changes = (r.changes || []).map(function (c) { return h.plan(c); });
          var summary = [r.message].concat((r.questions || []).map(function (q) { return 'Hỏi: ' + q.q; }), changes.map(function (c) { return 'Đề xuất: ' + c.title + ' ' + c.desc; })).filter(Boolean).join('\n');
          this.msgs.push({ role: 'assistant', content: [{ type: 'text', text: summary }] });
          this.log.push({ who: 'bot', text: r.message, questions: r.questions || [], changes: changes });
        } catch (e) { this.msgs.pop(); this.log.push({ who: 'bot', text: '⚠️ ' + e.message }); }
        this.busy = false; this.scroll();
      },
      async apply(m) {
        var todo = m.changes.filter(function (c) { return c.ok && c.on && !c.done; }); if (!todo.length) return;
        this.applying = true; var n = 0;
        for (var i = 0; i < todo.length; i++) {
          try { await todo[i].run(); todo[i].done = true; todo[i].on = false; n++; } catch (e) { this.log.push({ who: 'bot', text: '⚠️ ' + todo[i].title + ': ' + e.message }); break; }
        }
        this.applying = false;
        var h = this.host(); if (h && h.after) { try { await h.after(n); } catch (e) {} }
        this.scroll();
      },
    };
  }
  function boot() {
    var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    var d = document.createElement('div'); d.innerHTML = html; document.body.appendChild(d.firstChild);
  }
  document.addEventListener('alpine:init', function () { window.Alpine.data('aiPanel', panel); });
  if (document.body) boot(); else document.addEventListener('DOMContentLoaded', boot);
})();
