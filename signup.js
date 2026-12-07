/* SolarBidDesk digest signup (r6).
   Primary: fetch POST as text/plain (simple CORS request, no preflight) to the
   Apps Script /exec URL. fetch follows its 302 to script.googleusercontent.com
   and we read the JSON. Go to /thanks/ only when the reply says ok:true.
   Fallback: if the reply cannot be read (network error, timeout, not JSON),
   post once more in a hidden iframe with the SAME request id (the server
   dedupes it) and say we could not confirm the signup. Never fake success.
   No JavaScript: the form posts normally and the relay returns an HTML page
   with a visible message and a user-clicked target=_top link.
   Analytics: the form's inline onsubmit (GoatCounter) must fire exactly once
   per submission, so this handler only calls preventDefault and never stops
   propagation, except to swallow a duplicate submit while one is in flight. */
(function () {
  var FALLBACK = "We could not confirm your signup, please email info@solarbiddesk.com";
  var FRAME = "sbd-signup-frame";
  var TIMEOUT_MS = 10000;

  function safeNext(value) {
    var s = (value == null) ? "" : String(value).trim();
    if (!s || s.charAt(0) !== "/") return "/thanks/";
    if (s.indexOf("//") !== -1 || s.indexOf("\\") !== -1 || s.indexOf("%") !== -1) return "/thanks/";
    if (/[\u0000-\u001f\u007f]/.test(s)) return "/thanks/";
    var path = s.split("?")[0].split("#")[0].split("/");
    for (var i = 0; i < path.length; i++) {
      if (path[i] === "." || path[i] === "..") return "/thanks/";
    }
    if (s === "/thanks" || s === "/thanks/" || s.indexOf("/thanks/") === 0 || s.indexOf("/thanks?") === 0) {
      return s === "/thanks" ? "/thanks/" : s;
    }
    return "/thanks/";
  }

  function newId() {
    var a = "";
    try {
      var buf = new Uint8Array(16);
      (window.crypto || window.msCrypto).getRandomValues(buf);
      for (var i = 0; i < buf.length; i++) a += (buf[i] < 16 ? "0" : "") + buf[i].toString(16);
      return a;
    } catch (_) {}
    for (var j = 0; j < 32; j++) a += Math.floor(Math.random() * 16).toString(16);
    return a;
  }

  // One id per form until a signup is confirmed, so a retry after an unreadable reply is deduped.
  function ensureId(form) {
    var el = form.querySelector('input[name="_id"]');
    if (!el) {
      el = document.createElement("input");
      el.type = "hidden";
      el.name = "_id";
      form.appendChild(el);
    }
    if (!el.value) el.value = newId();
    return el.value;
  }

  function messageFor(obj) {
    if (obj && obj.message) return obj.message;
    return FALLBACK;
  }

  function showStatus(form, kind, message) {
    var box = form.querySelector(".signup-status");
    if (!box) {
      box = document.createElement("p");
      box.className = "signup-status";
      box.setAttribute("role", "status");
      form.appendChild(box);
    }
    box.textContent = message || "";
    box.setAttribute("data-state", kind || "");
    box.hidden = !message;
  }

  function setBusy(form, busy) {
    form.setAttribute("data-busy", busy ? "1" : "");
    var btn = form.querySelector('button[type="submit"], input[type="submit"]');
    if (btn) btn.disabled = !!busy;
  }

  function payload(form) {
    var data = {};
    var fd = new FormData(form);
    fd.forEach(function (v, k) { data[k] = v; });
    data.signup = "1";
    data._json = "1";
    return data;
  }

  // Unconfirmed: send the same request id once more in a hidden iframe (a native form.submit()
  // dispatches no submit event, so analytics do not fire again), then say we could not confirm.
  // Each fallback creates its own iframe so an older timer cannot remove a newer one.
  function fallbackUnconfirmed(form) {
    var iframe = null;
    var tmp = null;
    try {
      var name = FRAME + "-" + String(Date.now()) + "-" + String(Math.floor(Math.random() * 1e9));
      iframe = document.createElement("iframe");
      iframe.id = name;
      iframe.name = name;
      iframe.title = "Signup";
      iframe.style.cssText = "position:absolute;width:0;height:0;border:0;overflow:hidden;";
      document.body.appendChild(iframe);
      tmp = form.cloneNode(true);
      tmp.style.display = "none";
      tmp.setAttribute("target", name);
      document.body.appendChild(tmp);
      HTMLFormElement.prototype.submit.call(tmp);
    } catch (_) {
    } finally {
      setTimeout(function () {
        if (tmp && tmp.parentNode) tmp.parentNode.removeChild(tmp);
        if (iframe && iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 10000);
    }
    showStatus(form, "error", FALLBACK);
    setBusy(form, false);
  }

  document.addEventListener("submit", function (ev) {
    var form = ev.target;
    if (!form || !form.classList || !form.classList.contains("signup")) return;
    ev.preventDefault();
    if (form.getAttribute("data-busy") === "1") {
      // A second submit while one is in flight: drop it, and do not let it fire analytics again.
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      return;
    }
    var nextEl = form.querySelector('input[name="_next"]');
    var next = safeNext(nextEl ? nextEl.value : "");
    var action = form.getAttribute("action") || "";
    setBusy(form, true);
    showStatus(form, "pending", "Sending...");
    if (!action) {
      showStatus(form, "error", FALLBACK);
      setBusy(form, false);
      return;
    }
    ensureId(form);

    var ctl = (typeof AbortController === "function") ? new AbortController() : null;
    var timer = ctl ? setTimeout(function () { ctl.abort(); }, TIMEOUT_MS) : null;
    var opts = {
      method: "POST",
      mode: "cors",
      redirect: "follow",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload(form))
    };
    if (ctl) opts.signal = ctl.signal;

    fetch(action, opts).then(function (res) {
      return res.text().then(function (text) {
        var obj = null;
        try { obj = JSON.parse(text); } catch (_) { obj = null; }
        return obj;
      });
    }).then(function (obj) {
      if (timer) clearTimeout(timer);
      if (obj && obj.ok === true) {
        window.location.href = next;
        return;
      }
      if (obj) {
        showStatus(form, "error", messageFor(obj));
        setBusy(form, false);
        return;
      }
      fallbackUnconfirmed(form);
    }).catch(function () {
      if (timer) clearTimeout(timer);
      fallbackUnconfirmed(form);
    });
  }, true);
})();
