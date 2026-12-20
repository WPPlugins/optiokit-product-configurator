/*!
 * OptioKit — visual builder (WordPress admin)
 *
 * Edits the product definition visually and keeps the JSON in the
 * #optiokit_config textarea (the field that is saved) in sync. The JSON stays
 * the source of truth: the builder edits the keys it knows and leaves every
 * other key alone, so advanced settings (svg variables, …) survive a save
 * from the builder untouched.
 *
 * Live preview: the real engine (core/configurator.js) runs in an iframe, so
 * the preview gets true desktop / mobile breakpoints and no wp-admin CSS.
 *
 * Boot data (wp_localize_script): window.OPTIOKIT_BUILDER =
 *   { coreCss, coreJs, example, lang, title, edition, proUrl }
 *
 * Works without wp.media / wp.i18n (falls back to URL fields / English), so
 * the standalone harness in demo/builder.html runs it outside WordPress.
 */
(function () {
  "use strict";

  var wpI18n = window.wp && window.wp.i18n;
  var __ = wpI18n ? wpI18n.__ : function (s) { return s; };
  var sprintf = wpI18n ? wpI18n.sprintf : function (s) {
    var args = Array.prototype.slice.call(arguments, 1);
    var i = 0;
    return s.replace(/%(?:(\d)\$)?[sd]/g, function (m, pos) {
      return String(pos ? args[pos - 1] : args[i++]);
    });
  };

  var BOOT = window.OPTIOKIT_BUILDER || {};


  /* --------------------------------------------------------- text packs */

  var TEXTS_EN = {
    included: "Included",
    basePrice: "Base price",
    total: "Total",
    orderCta: "Review & order",
    submit: "Submit order",
    submitting: "Submitting…",
    successTitle: "Thank you!",
    successBody: "Your order has been received. We will contact you shortly.",
    requiredField: "Please fill in this field.",
    invalidEmail: "Please enter a valid email address.",
    requiresNote: "Requires: {items}",
    submitError: "Something went wrong. Please try again.",
    requestPrice: "Price on request",
    priceHint: ""
  };

  var TEXTS_DE = {
    included: "Inklusive",
    basePrice: "Grundpreis",
    total: "Gesamt",
    orderCta: "Prüfen & bestellen",
    submit: "Bestellung senden",
    submitting: "Wird gesendet…",
    successTitle: "Vielen Dank!",
    successBody: "Ihre Bestellung ist eingegangen. Wir melden uns in Kürze.",
    requiredField: "Bitte füllen Sie dieses Feld aus.",
    invalidEmail: "Bitte geben Sie eine gültige E-Mail-Adresse ein.",
    requiresNote: "Erfordert: {items}",
    submitError: "Etwas ist schiefgelaufen. Bitte erneut versuchen.",
    requestPrice: "Preis auf Anfrage",
    priceHint: ""
  };

  // [key, what it is] — the Texts tab, in the order a customer meets them
  function textFields() {
    var list = [
      ["orderCta", __("Button in the price bar", "optiokit-product-configurator")],
      ["included", __("Price label for options at no extra cost", "optiokit-product-configurator")],
      ["requestPrice", __("Price label for “price on request” options", "optiokit-product-configurator")],
      ["priceHint", __("Small note under the total in the price bar", "optiokit-product-configurator")]
    ];
    list.push(
      ["requiresNote", __("Rule hint on an option ({items} = option names)", "optiokit-product-configurator")],
      ["basePrice", __("Summary: base price", "optiokit-product-configurator")],
      ["total", __("Summary: total", "optiokit-product-configurator")]);
    list.push(
      ["submit", __("Submit button (if the order form sets no label)", "optiokit-product-configurator")],
      ["submitting", __("Submit button while sending", "optiokit-product-configurator")],
      ["successTitle", __("Success heading", "optiokit-product-configurator")],
      ["successBody", __("Success message", "optiokit-product-configurator")],
      ["requiredField", __("Error: required field empty", "optiokit-product-configurator")],
      ["invalidEmail", __("Error: invalid email", "optiokit-product-configurator")],
      ["submitError", __("Error: sending failed", "optiokit-product-configurator")]);
    return list;
  }

  /* --------------------------------------------------------- state */

  var cfg = null;           // the definition being edited
  var brokenRaw = null;     // stored text that is not valid JSON (JSON tab only)
  var brokenError = "";
  var activeTab = "steps";
  var openCards = {};       // card key -> expanded
  var autoIds = typeof WeakSet !== "undefined" ? new WeakSet() : null; // ids that still follow their label
  var idInputs = typeof WeakMap !== "undefined" ? new WeakMap() : null; // obj -> visible ID input
  var dirty = false;
  var jsonDirty = false;
  var field, form;
  var els = {};
  var preview = { frame: null, win: null, inst: null, touched: false, timer: null,
    mode: storeGet("pcfgb-preview-mode") || "desktop" };

  /* --------------------------------------------------------- helpers */

  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function storeGet(k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } }
  function storeSet(k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* private mode */ } }

  function escAttr(v) {
    return String(v).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  }

  function h(tag, props) {
    var node = document.createElement(tag);
    props = props || {};
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (k === "value") node.value = v;
      else if (k === "checked") node.checked = true;
      else if (k === "selected") node.selected = true;
      else if (k.slice(0, 2) === "on") node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }

  function add(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { add(node, c); }); return; }
    node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }

  function move(arr, i, d) {
    var j = i + d;
    if (j < 0 || j >= arr.length) return;
    var tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }

  function slug(s) {
    var out = String(s || "").toLowerCase()
      .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
    if (out.normalize) out = out.normalize("NFD").replace(/[̀-ͯ]/g, "");
    return out.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  }

  function uniqueId(base, taken) {
    base = base || "item";
    var id = base;
    var n = 2;
    while (taken[id]) id = base + "-" + n++;
    return id;
  }

  function markAuto(obj) { if (autoIds) autoIds.add(obj); }
  function isAuto(obj) { return !!(autoIds && autoIds.has(obj)); }
  function unmarkAuto(obj) { if (autoIds) autoIds["delete"](obj); }

  function money(v) {
    var p = (cfg && cfg.product) || {};
    try {
      return new Intl.NumberFormat(p.locale || undefined, {
        style: "currency", currency: p.currency || "EUR", maximumFractionDigits: 2
      }).format(v);
    } catch (e) {
      return String(v);
    }
  }

  function contentSteps() {
    return cfg.steps.filter(function (s) { return s.type !== "summary"; });
  }

  function eachOption(fn) {
    cfg.steps.forEach(function (step) {
      (step.groups || []).forEach(function (group) {
        (group.options || []).forEach(function (option) { fn(option, group, step); });
      });
    });
  }

  function findOption(id) {
    var hit = null;
    eachOption(function (option, group, step) {
      if (!hit && option.id === id) hit = { option: option, group: group, step: step };
    });
    return hit;
  }

  function takenOptionIds(except) {
    var taken = {};
    eachOption(function (o) { if (o !== except) taken[o.id] = true; });
    return taken;
  }

  function takenGroupIds(except) {
    var taken = {};
    cfg.steps.forEach(function (s) {
      (s.groups || []).forEach(function (g) { if (g !== except) taken[g.id] = true; });
    });
    return taken;
  }

  function takenStepIds(except) {
    var taken = {};
    cfg.steps.forEach(function (s) { if (s !== except) taken[s.id] = true; });
    return taken;
  }


  /* ------------------------------------------- id changes & references */

  // option ids are referenced elsewhere in the definition — rename everywhere
  function setOptionId(option, next) {
    var old = option.id;
    if (old === next) return;
    option.id = next;
    eachOption(function (o) {
      ["requires", "excludes"].forEach(function (k) {
        if (Array.isArray(o[k])) o[k] = o[k].map(function (x) { return x === old ? next : x; });
      });
    });
    moveOpen("o", old, next);
  }

  function removeOptionRefs(id) {
    eachOption(function (o) {
      ["requires", "excludes"].forEach(function (k) {
        if (!Array.isArray(o[k])) return;
        o[k] = o[k].filter(function (x) { return x !== id; });
        if (!o[k].length) delete o[k];
      });
    });
  }

  function moveOpen(prefix, from, to) {
    if (openCards[prefix + ":" + from]) {
      openCards[prefix + ":" + to] = true;
      delete openCards[prefix + ":" + from];
    }
  }

  // while an object is "auto", its id follows its label (new items only;
  // ids of stored definitions are never touched behind the user's back)
  function followLabel(kind, obj, label) {
    if (!isAuto(obj)) return;
    var next;
    if (kind === "o") {
      next = uniqueId(slug(label) || "option", takenOptionIds(obj));
      setOptionId(obj, next);
    } else {
      var taken = kind === "g" ? takenGroupIds(obj) : kind === "s" ? takenStepIds(obj) : null;
      if (!taken) return;
      next = uniqueId(slug(label) || (kind === "g" ? "group" : "step"), taken);
      moveOpen(kind, obj.id, next);
      obj.id = next;
    }
    var input = idInputs && idInputs.get(obj);
    if (input) input.value = obj.id;
  }

  /* --------------------------------------------------------- definition */

  function starter() {
    var de = BOOT.lang === "de";
    var texts = de ? TEXTS_DE : TEXTS_EN;
    var c = {
      product: {
        kicker: de ? "Konfigurator" : "Configurator",
        name: BOOT.title || (de ? "Neues Produkt" : "New product"),
        basePrice: 0,
        currency: "EUR",
        locale: de ? "de-DE" : "en-GB"
      },
      i18n: clone(texts),
      preview: { type: "image", image: "" },
      steps: [
        {
          id: "design",
          label: "Design",
          groups: [
            {
              id: de ? "farbe" : "colour",
              label: de ? "Farbe" : "Colour",
              type: "swatch",
              caption: true,
              options: [
                { id: de ? "schwarz" : "black", label: de ? "Schwarz" : "Black", price: 0, swatch: "#1c1917", "default": true },
                { id: de ? "weiss" : "white", label: de ? "Weiß" : "White", price: 0, swatch: "#f5f5f4" }
              ]
            }
          ]
        },
        { id: "summary", label: de ? "Übersicht" : "Summary", type: "summary" }
      ],
      order: {
        submitLabel: texts.submit,
        fields: [
          { id: "name", label: "Name", type: "text", required: true, autocomplete: "name" },
          { id: "email", label: de ? "E-Mail" : "Email", type: "email", required: true, autocomplete: "email" },
          { id: "message", label: de ? "Nachricht (optional)" : "Message (optional)", type: "textarea" }
        ]
      }
    };
    // a brand-new definition: let its ids follow the labels as they are edited
    // (order fields keep their fixed keys — the server relies on "email")
    c.steps.forEach(function (s) {
      if (s.type === "summary") return;
      markAuto(s);
      s.groups.forEach(function (g) {
        markAuto(g);
        g.options.forEach(markAuto);
      });
    });
    return c;
  }

  // make a stored definition safe to edit: fill in what the builder needs,
  // never drop keys it doesn't know
  function normalize(c) {
    if (!isObj(c.product)) c.product = {};
    if (!Array.isArray(c.steps)) c.steps = [];
    if (!isObj(c.order)) c.order = {};
    if (!Array.isArray(c.order.fields)) c.order.fields = [];
    if (!isObj(c.i18n)) c.i18n = {};
    if (!isObj(c.preview)) c.preview = { type: "image" };

    var stepIds = {};
    var groupIds = {};
    var optionIds = {};
    c.steps = c.steps.filter(isObj);
    c.steps.forEach(function (s) {
      if (!s.id) s.id = uniqueId(slug(s.label) || "step", stepIds);
      stepIds[s.id] = true;
      if (s.type === "summary") return;
      if (!Array.isArray(s.groups)) s.groups = [];
      s.groups = s.groups.filter(isObj);
      s.groups.forEach(function (g) {
        if (!g.id) g.id = uniqueId(slug(g.label) || "group", groupIds);
        groupIds[g.id] = true;
        if (!Array.isArray(g.options)) g.options = [];
        g.options = g.options.filter(isObj);
        g.options.forEach(function (o) {
          if (!o.id) o.id = uniqueId(slug(o.label) || "option", optionIds);
          optionIds[o.id] = true;
        });
      });
    });

    // exactly one summary step, always last (it holds the order form)
    var summary = null;
    c.steps = c.steps.filter(function (s) {
      if (s.type !== "summary") return true;
      if (!summary) summary = s;
      return false;
    });
    if (!summary) {
      summary = { id: uniqueId("summary", stepIds), label: BOOT.lang === "de" ? "Übersicht" : "Summary", type: "summary" };
    }
    c.steps.push(summary);
    return c;
  }


  /* --------------------------------------------------------- change cycle */

  function changed(structural) {
    dirty = true;
    if (structural) renderPanel();
    syncField();
    validate();
    schedulePreview();
  }

  function syncField() {
    if (cfg) field.value = JSON.stringify(cfg, null, 2);
  }

  /* --------------------------------------------------------- form controls */

  function fieldWrap(label, control, help, extraClass) {
    return h("label", { "class": "pcfgb-field" + (extraClass ? " " + extraClass : "") },
      label ? h("span", { "class": "pcfgb-field__label", text: label }) : null,
      control,
      help ? h("span", { "class": "pcfgb-field__help", text: help }) : null);
  }

  // text / number / textarea bound to obj[key]
  function textField(label, obj, key, opts) {
    opts = opts || {};
    var multi = !!opts.multiline;
    var input = h(multi ? "textarea" : "input", {
      type: multi ? null : (opts.number ? "number" : (opts.type || "text")),
      step: opts.number ? "any" : null,
      "class": "pcfgb-input" + (opts.mono ? " is-mono" : ""),
      placeholder: opts.placeholder || null,
      rows: multi ? String(opts.rows || 3) : null,
      spellcheck: opts.mono ? "false" : null,
      value: obj[key] === undefined || obj[key] === null ? "" : String(obj[key])
    });
    input.addEventListener("input", function () {
      var v = input.value;
      if (opts.number) {
        if (v === "") {
          if (opts.keepZero) obj[key] = 0; else delete obj[key];
        } else {
          var n = parseFloat(v);
          if (!isNaN(n)) obj[key] = n;
        }
      } else if (v === "" && !opts.keepEmpty) {
        delete obj[key];
      } else {
        obj[key] = v;
      }
      if (opts.onInput) opts.onInput(v, input);
      changed(false);
    });
    return fieldWrap(label, input, opts.help, opts.wide ? "is-wide" : null);
  }

  function checkField(label, checked, onChange, help) {
    var input = h("input", { type: "checkbox", checked: !!checked });
    input.addEventListener("change", function () { onChange(input.checked); });
    return h("label", { "class": "pcfgb-check" }, input, h("span", { text: label }),
      help ? h("span", { "class": "pcfgb-field__help", text: help }) : null);
  }

  function selectField(label, choices, current, onChange, help) {
    var sel = h("select", { "class": "pcfgb-input" });
    choices.forEach(function (c) {
      sel.appendChild(h("option", { value: c[0], text: c[1], selected: c[0] === current }));
    });
    sel.addEventListener("change", function () { onChange(sel.value); });
    return fieldWrap(label, sel, help);
  }

  function colorField(label, current, onChange) {
    var value = /^#[0-9a-f]{6}$/i.test(current || "") ? current : "#808080";
    var picker = h("input", { type: "color", "class": "pcfgb-color", value: value });
    var hex = h("input", { type: "text", "class": "pcfgb-input is-mono pcfgb-hex", value: current || "", placeholder: "#000000", maxlength: "7" });
    picker.addEventListener("input", function () { hex.value = picker.value; onChange(picker.value); });
    hex.addEventListener("input", function () {
      var v = hex.value.trim();
      if (/^#[0-9a-f]{6}$/i.test(v)) { picker.value = v; onChange(v); }
    });
    return fieldWrap(label, h("span", { "class": "pcfgb-colorrow" }, picker, hex));
  }

  function pickMedia(title, cb) {
    if (!(window.wp && window.wp.media)) return;
    var frame = window.wp.media({
      title: title,
      library: { type: "image" },
      button: { text: __("Use this image", "optiokit-product-configurator") },
      multiple: false
    });
    frame.on("select", function () {
      var a = frame.state().get("selection").first().toJSON();
      cb((a.sizes && a.sizes.large && a.sizes.large.url) || a.url);
    });
    frame.open();
  }

  function mediaField(label, current, onChange, help) {
    var box = h("div", { "class": "pcfgb-media" });
    function draw(url) {
      box.innerHTML = "";
      box.appendChild(url
        ? h("img", { "class": "pcfgb-media__thumb", src: url, alt: "" })
        : h("span", { "class": "pcfgb-media__thumb is-empty", "aria-hidden": "true" }));
      var input = h("input", { type: "url", "class": "pcfgb-input is-mono", value: url || "", placeholder: "https://…" });
      input.addEventListener("input", function () { onChange(input.value.trim()); });
      input.addEventListener("change", function () { draw(input.value.trim()); });
      var col = h("span", { "class": "pcfgb-media__col" }, input);
      var btns = h("span", { "class": "pcfgb-media__btns" });
      if (window.wp && window.wp.media) {
        btns.appendChild(h("button", {
          type: "button", "class": "button",
          text: url ? __("Replace", "optiokit-product-configurator") : __("Choose image", "optiokit-product-configurator"),
          onclick: function () { pickMedia(label, function (u) { onChange(u); draw(u); }); }
        }));
      }
      if (url) {
        btns.appendChild(h("button", {
          type: "button", "class": "button-link pcfgb-danger-link", text: __("Remove", "optiokit-product-configurator"),
          onclick: function () { onChange(""); draw(""); }
        }));
      }
      col.appendChild(btns);
      box.appendChild(col);
    }
    draw(current || "");
    return fieldWrap(label, box, help);
  }

  // edits a few keys of obj as a JSON object (advanced data the builder
  // has no UI for yet, such as svg variables)
  function jsonField(label, obj, keys, help) {
    var data = {};
    keys.forEach(function (k) { if (obj[k] !== undefined) data[k] = obj[k]; });
    var ta = h("textarea", {
      "class": "pcfgb-input is-mono", rows: "4", spellcheck: "false",
      value: Object.keys(data).length ? JSON.stringify(data, null, 2) : ""
    });
    var err = h("span", { "class": "pcfgb-field__error" });
    ta.addEventListener("change", function () {
      var v = ta.value.trim();
      var parsed = {};
      if (v) {
        try { parsed = JSON.parse(v); } catch (e) { err.textContent = e.message; return; }
        if (!isObj(parsed)) { err.textContent = __("Must be a JSON object.", "optiokit-product-configurator"); return; }
      }
      err.textContent = "";
      keys.forEach(function (k) {
        if (parsed[k] === undefined) delete obj[k]; else obj[k] = parsed[k];
      });
      changed(false);
    });
    return fieldWrap(label, h("span", { "class": "pcfgb-col" }, ta, err), help, "is-wide");
  }

  function iconButton(icon, label, onClick, disabled) {
    return h("button", {
      type: "button", "class": "pcfgb-icon", title: label, "aria-label": label,
      disabled: !!disabled, text: icon,
      onclick: function (e) { e.stopPropagation(); onClick(); }
    });
  }

  function row() {
    var r = h("div", { "class": "pcfgb-row" });
    for (var i = 0; i < arguments.length; i++) add(r, arguments[i]);
    return r;
  }

  // collapsible card; body is only built while open
  function card(opts) {
    var isOpen = !!openCards[opts.key];
    var el = h("div", { "class": "pcfgb-card" + (isOpen ? " is-open" : "") + (opts.className ? " " + opts.className : "") });
    var title = h("span", { "class": "pcfgb-card__title", text: opts.title });
    var meta = h("span", { "class": "pcfgb-card__meta", text: opts.meta || "" });
    var toggle = h("button", {
      type: "button", "class": "pcfgb-card__toggle", "aria-expanded": isOpen ? "true" : "false",
      onclick: function () { openCards[opts.key] = !isOpen; renderPanel(); }
    },
      h("span", { "class": "pcfgb-card__chev", "aria-hidden": "true" }),
      opts.dot || null,
      title,
      opts.badges || null,
      meta);
    el.appendChild(h("div", { "class": "pcfgb-card__head" }, toggle,
      h("span", { "class": "pcfgb-card__actions" }, opts.actions || [])));
    if (isOpen) {
      var body = h("div", { "class": "pcfgb-card__body" });
      opts.body(body, title, meta, opts.dot || null);
      el.appendChild(body);
    }
    return el;
  }

  function swatchDot(color, image) {
    var dot = h("span", { "class": "pcfgb-dot", "aria-hidden": "true" });
    if (image) dot.style.backgroundImage = "url('" + String(image).replace(/'/g, "%27") + "')";
    if (color) dot.style.backgroundColor = color;
    return dot;
  }

  /* --------------------------------------------------------- shell */

  function tabs() {
    var list = [
      ["steps", __("Steps & options", "optiokit-product-configurator")],
      ["product", __("Product & preview", "optiokit-product-configurator")]
    ];
    list.push(
      ["order", __("Order form", "optiokit-product-configurator")],
      ["texts", __("Texts", "optiokit-product-configurator")]);
    list.push(["pro", "Pro ✦"]);
    list.push(["json", "JSON"]);
    return list;
  }

  function buildShell(root) {
    els.tabs = h("nav", { "class": "pcfgb-tabs", role: "tablist", "aria-label": __("Builder sections", "optiokit-product-configurator") });
    els.issues = h("div", { "class": "pcfgb-issues", "aria-live": "polite" });
    els.panel = h("div", { "class": "pcfgb-panel", role: "tabpanel" });
    els.frameWrap = h("div", { "class": "pcfgb-frame-wrap" });
    els.previewError = h("div", { "class": "pcfgb-preview-error", hidden: true });

    var modeBtns = [["desktop", __("Desktop", "optiokit-product-configurator")], ["mobile", __("Mobile", "optiokit-product-configurator")]].map(function (m) {
      return h("button", {
        type: "button", "class": "pcfgb-seg" + (preview.mode === m[0] ? " is-active" : ""), "data-mode": m[0], text: m[1],
        onclick: function () {
          preview.mode = m[0];
          storeSet("pcfgb-preview-mode", m[0]);
          els.modeBtns.forEach(function (b) { b.classList.toggle("is-active", b.getAttribute("data-mode") === m[0]); });
          layoutFrame();
        }
      });
    });
    els.modeBtns = modeBtns;

    var aside = h("aside", { "class": "pcfgb-preview", "aria-label": __("Live preview", "optiokit-product-configurator") },
      h("div", { "class": "pcfgb-preview__bar" },
        h("span", { "class": "pcfgb-preview__title", text: __("Live preview", "optiokit-product-configurator") }),
        h("span", { "class": "pcfgb-segs" }, modeBtns),
        h("button", {
          type: "button", "class": "button-link", text: __("Reset", "optiokit-product-configurator"),
          title: __("Back to the default selection", "optiokit-product-configurator"),
          onclick: function () { preview.touched = false; renderPreview(); }
        })),
      els.frameWrap,
      els.previewError);

    // the edit screen is single-column, so WordPress's Publish box sits far
    // below — mirror its button up here (it submits the same form)
    var publish = document.getElementById("publish");
    var save = publish ? h("button", {
      type: "button", "class": "button button-primary pcfgb-save",
      text: publish.value || __("Save", "optiokit-product-configurator"),
      title: __("Save (⌘/Ctrl + S)", "optiokit-product-configurator"),
      onclick: function () { publish.click(); }
    }) : null;
    if (publish) {
      document.addEventListener("keydown", function (e) {
        if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && (e.key === "s" || e.key === "S")) {
          e.preventDefault();
          publish.click();
        }
      });
    }

    root.innerHTML = "";
    root.classList.remove("pcfgb-loading");
    root.classList.add("pcfgb");
    root.appendChild(h("div", { "class": "pcfgb-main" },
      h("div", { "class": "pcfgb-head" }, els.tabs, save),
      els.issues, els.panel));
    root.appendChild(aside);
  }

  function renderTabs() {
    els.tabs.innerHTML = "";
    tabs().forEach(function (t) {
      var unavailable = !cfg && t[0] !== "json"; // no valid definition yet
      els.tabs.appendChild(h("button", {
        type: "button", role: "tab",
        "class": "pcfgb-tab" + (t[0] === "pro" ? " pcfgb-tab--pro" : "") + (activeTab === t[0] ? " is-active" : ""),
        "aria-selected": activeTab === t[0] ? "true" : "false", disabled: unavailable, text: t[1],
        onclick: function () {
          if (activeTab === "json" && jsonDirty && !applyJson()) return;
          activeTab = t[0];
          renderTabs();
          renderPanel();
        }
      }));
    });
  }

  function renderPanel() {
    var panel = els.panel;
    panel.innerHTML = "";
    if (!cfg) { renderJson(panel); return; }
    var renderers = {
      steps: renderSteps,
      product: renderProduct,
      order: renderOrder,
      texts: renderTexts,
      json: renderJson
    };
    renderers.pro = renderProTab;
    (renderers[activeTab] || renderSteps)(panel);
  }

  function intro(text) { return h("p", { "class": "pcfgb-intro", text: text }); }

  /* --------------------------------------------------------- steps tab */

  function renderSteps(panel) {
    panel.appendChild(intro(__("Each step is a section of the configurator. Steps hold option groups, groups hold the options customers choose from. The summary with the order form always comes last.", "optiokit-product-configurator")));
    var steps = contentSteps();
    steps.forEach(function (step, i) { panel.appendChild(stepCard(step, i, steps.length)); });
    panel.appendChild(h("button", { type: "button", "class": "button pcfgb-add", text: "+ " + __("Add step", "optiokit-product-configurator"), onclick: addStep }));
    panel.appendChild(summaryCard(cfg.steps[cfg.steps.length - 1]));
  }

  function addStep() {
    var step = { id: uniqueId("step", takenStepIds()), label: __("New step", "optiokit-product-configurator"), groups: [] };
    markAuto(step);
    cfg.steps.splice(cfg.steps.length - 1, 0, step);
    addGroup(step);
    openCards["s:" + step.id] = true;
    changed(true);
  }

  function addGroup(step) {
    var group = { id: uniqueId("options", takenGroupIds()), label: __("Options", "optiokit-product-configurator"), options: [] };
    markAuto(group);
    step.groups.push(group);
    addOption(group, __("Option A", "optiokit-product-configurator"), true);
    addOption(group, __("Option B", "optiokit-product-configurator"), false);
    openCards["g:" + group.id] = true;
    return group;
  }

  function addOption(group, label, isDefault) {
    var option = { id: uniqueId(slug(label) || "option", takenOptionIds()), label: label, price: 0 };
    if (isDefault) option["default"] = true;
    if (group.type === "swatch") option.swatch = "#808080";
    markAuto(option);
    group.options.push(option);
    return option;
  }


  function stepCard(step, i, n) {
    var groups = step.groups || [];
    return card({
      key: "s:" + step.id,
      className: "pcfgb-card--step",
      title: step.label || __("Untitled step", "optiokit-product-configurator"),
      meta: sprintf(groups.length === 1 ? __("%d group", "optiokit-product-configurator") : __("%d groups", "optiokit-product-configurator"), groups.length),
      actions: [
        iconButton("↑", __("Move up", "optiokit-product-configurator"), function () { move(cfg.steps, i, -1); changed(true); }, i === 0),
        iconButton("↓", __("Move down", "optiokit-product-configurator"), function () { move(cfg.steps, i, 1); changed(true); }, i === n - 1),
        iconButton("✕", __("Delete step", "optiokit-product-configurator"), function () {
          if (!window.confirm(sprintf(__("Delete the step “%s” and all its options?", "optiokit-product-configurator"), step.label || step.id))) return;
          groups.forEach(function (g) { (g.options || []).forEach(function (o) { removeOptionRefs(o.id); }); });
          cfg.steps.splice(cfg.steps.indexOf(step), 1);
          changed(true);
        })
      ],
      body: function (body, titleEl) {
        var nameRow = row(
          textField(__("Step name", "optiokit-product-configurator"), step, "label", {
            keepEmpty: true,
            onInput: function (v) { titleEl.textContent = v || __("Untitled step", "optiokit-product-configurator"); followLabel("s", step, v); }
          })
        );
        body.appendChild(nameRow);
        body.appendChild(textField(__("Description", "optiokit-product-configurator"), step, "description", { multiline: true, rows: 2, wide: true }));
        groups.forEach(function (group, gi) { body.appendChild(groupCard(step, group, gi)); });
        body.appendChild(h("button", {
          type: "button", "class": "button pcfgb-add", text: "+ " + __("Add option group", "optiokit-product-configurator"),
          onclick: function () { addGroup(step); changed(true); }
        }));
      }
    });
  }

  function summaryCard(step) {
    return card({
      key: "s:" + step.id,
      className: "pcfgb-card--summary",
      title: step.label || __("Summary", "optiokit-product-configurator"),
      meta: __("Summary & order form — always last", "optiokit-product-configurator"),
      body: function (body, titleEl) {
        body.appendChild(row(textField(__("Step name", "optiokit-product-configurator"), step, "label", {
          keepEmpty: true,
          onInput: function (v) { titleEl.textContent = v || __("Summary", "optiokit-product-configurator"); }
        })));
        body.appendChild(textField(__("Description", "optiokit-product-configurator"), step, "description", { multiline: true, rows: 2, wide: true }));
        body.appendChild(h("p", { "class": "pcfgb-note" },
          __("The order form fields are set on the ", "optiokit-product-configurator"),
          h("button", { type: "button", "class": "button-link", text: __("Order form", "optiokit-product-configurator"), onclick: function () { activeTab = "order"; renderTabs(); renderPanel(); } }),
          __(" tab.", "optiokit-product-configurator")));
      }
    });
  }

  function groupCard(step, group, gi) {
    var options = group.options || [];
    var meta = [
      sprintf(options.length === 1 ? __("%d option", "optiokit-product-configurator") : __("%d options", "optiokit-product-configurator"), options.length),
      group.multiple ? __("choose any", "optiokit-product-configurator") : __("choose one", "optiokit-product-configurator")
    ];
    if (group.type === "swatch") meta.push(__("swatches", "optiokit-product-configurator"));
    return card({
      key: "g:" + group.id,
      className: "pcfgb-card--group",
      title: group.label || __("Untitled group", "optiokit-product-configurator"),
      meta: meta.join(" · "),
      actions: [
        iconButton("↑", __("Move up", "optiokit-product-configurator"), function () { move(step.groups, gi, -1); changed(true); }, gi === 0),
        iconButton("↓", __("Move down", "optiokit-product-configurator"), function () { move(step.groups, gi, 1); changed(true); }, gi === step.groups.length - 1),
        iconButton("✕", __("Delete group", "optiokit-product-configurator"), function () {
          if (!window.confirm(sprintf(__("Delete the group “%s” and its options?", "optiokit-product-configurator"), group.label || group.id))) return;
          options.forEach(function (o) { removeOptionRefs(o.id); });
          step.groups.splice(gi, 1);
          changed(true);
        })
      ],
      body: function (body, titleEl) {
        body.appendChild(row(
          textField(__("Group name", "optiokit-product-configurator"), group, "label", {
            keepEmpty: true,
            onInput: function (v) { titleEl.textContent = v || __("Untitled group", "optiokit-product-configurator"); followLabel("g", group, v); }
          }),
          selectField(__("Display", "optiokit-product-configurator"), [
            ["cards", __("Cards", "optiokit-product-configurator")],
            ["swatch", __("Colour swatches", "optiokit-product-configurator")]
          ], group.type === "swatch" ? "swatch" : "cards", function (v) {
            if (v === "swatch") {
              group.type = "swatch";
              options.forEach(function (o) { if (!o.swatch) o.swatch = "#808080"; });
            } else {
              delete group.type;
            }
            changed(true);
          }),
          selectField(__("Customers can", "optiokit-product-configurator"), [
            ["one", __("Choose one", "optiokit-product-configurator")],
            ["any", __("Choose any (add-ons)", "optiokit-product-configurator")]
          ], group.multiple ? "any" : "one", function (v) {
            if (v === "any") {
              group.multiple = true;
            } else {
              delete group.multiple;
              var first = true; // a single-select group keeps one default at most
              options.forEach(function (o) {
                if (!o["default"]) return;
                if (first) first = false; else delete o["default"];
              });
            }
            changed(true);
          })
        ));
        body.appendChild(row(
          group.type === "swatch" ? null : checkField(__("Two columns", "optiokit-product-configurator"), group.columns === 2, function (on) {
            if (on) group.columns = 2; else delete group.columns;
            changed(false);
          }),
          checkField(__("Name the choice under the preview", "optiokit-product-configurator"), !!group.caption, function (on) {
            if (on) group.caption = true; else delete group.caption;
            changed(false);
          })
        ));
        var list = h("div", { "class": "pcfgb-options" });
        options.forEach(function (option, oi) { list.appendChild(optionCard(step, group, option, oi)); });
        body.appendChild(list);
        body.appendChild(h("button", {
          type: "button", "class": "button pcfgb-add", text: "+ " + __("Add option", "optiokit-product-configurator"),
          onclick: function () {
            var o = addOption(group, __("New option", "optiokit-product-configurator"), !group.multiple && !options.length);
            openCards["o:" + o.id] = true;
            changed(true);
          }
        }));
      }
    });
  }

  function priceMeta(option) {
    if (option.requestPrice) return __("on request", "optiokit-product-configurator");
    if (!option.price) return __("included", "optiokit-product-configurator");
    return (option.price > 0 ? "+ " : "− ") + money(Math.abs(option.price));
  }

  function optionDot(option) {
    if (option.swatch) return swatchDot(option.swatch);
    return null;
  }

  function optionCard(step, group, option, oi) {
    var options = group.options;
    return card({
      key: "o:" + option.id,
      className: "pcfgb-card--option",
      dot: optionDot(option),
      title: option.label || option.id,
      badges: option["default"] ? h("span", { "class": "pcfgb-badge", text: __("default", "optiokit-product-configurator") }) : null,
      meta: priceMeta(option),
      actions: [
        iconButton("↑", __("Move up", "optiokit-product-configurator"), function () { move(options, oi, -1); changed(true); }, oi === 0),
        iconButton("↓", __("Move down", "optiokit-product-configurator"), function () { move(options, oi, 1); changed(true); }, oi === options.length - 1),
        iconButton("⧉", __("Duplicate", "optiokit-product-configurator"), function () {
          var copy = clone(option);
          copy.label = sprintf(__("%s (copy)", "optiokit-product-configurator"), option.label || option.id);
          copy.id = uniqueId(option.id + "-copy", takenOptionIds());
          delete copy["default"];
          markAuto(copy);
          options.splice(oi + 1, 0, copy);
          openCards["o:" + copy.id] = true;
          changed(true);
        }),
        iconButton("✕", __("Delete option", "optiokit-product-configurator"), function () {
          options.splice(oi, 1);
          removeOptionRefs(option.id);
          changed(true);
        })
      ],
      body: function (body, titleEl, metaEl, dotEl) {
        var isSwatch = group.type === "swatch";
        function refreshMeta() { metaEl.textContent = priceMeta(option); }
        var mode = (cfg.preview && cfg.preview.type) || "image";
        var priceHelp = __("0 = included. Negative = discount.", "optiokit-product-configurator");

        body.appendChild(row(
          textField(__("Name", "optiokit-product-configurator"), option, "label", {
            keepEmpty: true,
            onInput: function (v) { titleEl.textContent = v || option.id; followLabel("o", option, v); }
          }),
          textField(__("Price", "optiokit-product-configurator"), option, "price", {
            number: true, keepZero: true, onInput: refreshMeta, help: priceHelp
          })
        ));
        if (!isSwatch) {
          body.appendChild(textField(__("Description", "optiokit-product-configurator"), option, "description", { multiline: true, rows: 2, wide: true }));
        }
        body.appendChild(row(
          checkField(group.multiple ? __("Selected by default", "optiokit-product-configurator") : __("Default choice", "optiokit-product-configurator"), !!option["default"], function (on) {
            if (on) {
              if (!group.multiple) options.forEach(function (o) { delete o["default"]; });
              option["default"] = true;
            } else {
              delete option["default"];
            }
            changed(true);
          }),
          checkField(__("Price on request", "optiokit-product-configurator"), !!option.requestPrice, function (on) {
            if (on) option.requestPrice = true; else delete option.requestPrice;
            changed(true);
          })
        ));

        if (isSwatch) {
          body.appendChild(row(colorField(__("Swatch colour", "optiokit-product-configurator"), option.swatch, function (v) {
            option.swatch = v;
            if (dotEl) dotEl.style.backgroundColor = v;
            changed(false);
          })));
        }

        if (mode === "image") {
          body.appendChild(mediaField(__("Preview image", "optiokit-product-configurator"), option.previewImage, function (v) {
            if (v) option.previewImage = v; else delete option.previewImage;
            changed(false);
          }, __("Shown while this option is selected. Leave empty to keep the current picture.", "optiokit-product-configurator")));
        }


        body.appendChild(rulesEditor(option, "requires", __("Requires", "optiokit-product-configurator"),
          __("Choosing this option also selects these.", "optiokit-product-configurator")));
        body.appendChild(rulesEditor(option, "excludes", __("Excludes", "optiokit-product-configurator"),
          __("Choosing this option deselects and blocks these.", "optiokit-product-configurator")));

        var adv = h("details", { "class": "pcfgb-advanced" }, h("summary", { text: __("Advanced", "optiokit-product-configurator") }));
        var idInput = h("input", { type: "text", "class": "pcfgb-input is-mono", value: option.id, spellcheck: "false" });
        if (idInputs) idInputs.set(option, idInput);
        var idErr = h("span", { "class": "pcfgb-field__error" });
        idInput.addEventListener("change", function () {
          var next = slug(idInput.value) || option.id;
          if (next !== option.id && takenOptionIds(option)[next]) {
            idErr.textContent = __("Another option already uses this ID.", "optiokit-product-configurator");
            idInput.value = option.id;
            return;
          }
          idErr.textContent = "";
          unmarkAuto(option);
          setOptionId(option, next);
          idInput.value = next;
          changed(true);
        });
        var idHelp = __("Used by rules and orders. Renaming updates the rules.", "optiokit-product-configurator");
        adv.appendChild(row(
          textField(__("SKU / article number", "optiokit-product-configurator"), option, "sku", { mono: true, help: __("Shown on the order. Defaults to the ID.", "optiokit-product-configurator") }),
          fieldWrap(__("ID", "optiokit-product-configurator"), h("span", { "class": "pcfgb-col" }, idInput, idErr),
            idHelp)
        ));
        if (mode === "svg") {
          adv.appendChild(jsonField(__("Preview data", "optiokit-product-configurator"), option, ["previewVars"],
            __("SVG mode: { \"previewVars\": { \"placeholder\": \"value\" } }", "optiokit-product-configurator")));
        }
        body.appendChild(adv);
      }
    });
  }


  function rulesEditor(option, key, label, help) {
    var list = Array.isArray(option[key]) ? option[key] : [];
    var chips = h("span", { "class": "pcfgb-chips" });
    list.forEach(function (id) {
      var hit = findOption(id);
      chips.appendChild(h("span", { "class": "pcfgb-chip" + (hit ? "" : " is-missing") },
        hit ? (hit.group.label ? hit.group.label + " · " : "") + (hit.option.label || id) : id + " ?",
        h("button", {
          type: "button", "class": "pcfgb-chip__x", "aria-label": __("Remove", "optiokit-product-configurator"), text: "×",
          onclick: function () {
            option[key] = list.filter(function (x) { return x !== id; });
            if (!option[key].length) delete option[key];
            changed(true);
          }
        })));
    });
    var sel = h("select", { "class": "pcfgb-input pcfgb-rules__add" },
      h("option", { value: "", text: __("+ Add option…", "optiokit-product-configurator") }));
    cfg.steps.forEach(function (step) {
      (step.groups || []).forEach(function (group) {
        var og = h("optgroup", { label: (step.label || step.id) + " — " + (group.label || group.id) });
        (group.options || []).forEach(function (o) {
          if (o === option || list.indexOf(o.id) !== -1) return;
          og.appendChild(h("option", { value: o.id, text: o.label || o.id }));
        });
        if (og.children.length) sel.appendChild(og);
      });
    });
    sel.addEventListener("change", function () {
      if (!sel.value) return;
      option[key] = list.concat([sel.value]);
      changed(true);
    });
    return fieldWrap(label, h("span", { "class": "pcfgb-rules" }, chips, sel), help, "is-wide");
  }

  /* --------------------------------------------------------- product tab */

  function renderProduct(panel) {
    var p = cfg.product;
    panel.appendChild(h("h3", { "class": "pcfgb-h", text: __("Product", "optiokit-product-configurator") }));
    panel.appendChild(row(
      textField(__("Product name", "optiokit-product-configurator"), p, "name", { keepEmpty: true }),
      textField(__("Small line above the name", "optiokit-product-configurator"), p, "kicker", { placeholder: __("Configurator", "optiokit-product-configurator") })
    ));
    panel.appendChild(row(
      textField(__("Base price", "optiokit-product-configurator"), p, "basePrice", { number: true, keepZero: true, help: __("Price before any options.", "optiokit-product-configurator") }),
      textField(__("Currency", "optiokit-product-configurator"), p, "currency", { mono: true, placeholder: "EUR", help: __("ISO code: EUR, USD, GBP, CHF…", "optiokit-product-configurator") }),
      textField(__("Number format", "optiokit-product-configurator"), p, "locale", { mono: true, placeholder: "de-DE", help: __("Locale for prices, e.g. de-DE, en-GB, en-US.", "optiokit-product-configurator") })
    ));


    renderPreviewSettings(panel);
  }


  function renderPreviewSettings(panel) {
    var pv = cfg.preview;
    var mode = pv.type || "image";
    panel.appendChild(h("h3", { "class": "pcfgb-h", text: __("Preview", "optiokit-product-configurator") }));
    var types = [
      ["image", __("Images — one picture per option", "optiokit-product-configurator")],
      ["svg", __("SVG template with placeholders (advanced)", "optiokit-product-configurator")]
    ];
    panel.appendChild(row(selectField(__("Preview type", "optiokit-product-configurator"), types, mode, function (v) {
      pv.type = v;
      changed(true);
    })));
    if (mode !== "svg") mode = "image";

    if (mode === "image") {
      panel.appendChild(mediaField(__("Main image", "optiokit-product-configurator"), pv.image, function (v) {
        if (v) pv.image = v; else delete pv.image;
        changed(false);
      }, __("Shown until an option with its own preview image is selected.", "optiokit-product-configurator")));
    } else if (mode === "svg") {
      var svgTemplateHelp = __("Use {{name}} placeholders; options fill them through Preview data.", "optiokit-product-configurator");
      panel.appendChild(textField(__("SVG template", "optiokit-product-configurator"), pv, "svg", {
        multiline: true, rows: 10, mono: true, wide: true,
        help: svgTemplateHelp
      }));
      var svgKeys = ["defaults"];
      var svgLabel = __("Defaults", "optiokit-product-configurator");
      var svgHelp = __("{ \"defaults\": { \"name\": \"value\" } }", "optiokit-product-configurator");
      panel.appendChild(jsonField(svgLabel, pv, svgKeys, svgHelp));
    }
  }



  /* --------------------------------------------------------- order tab */

  function renderOrder(panel) {
    var order = cfg.order;
    panel.appendChild(intro(__("The form at the end of the summary. Orders are saved under Configurator Orders and emailed to you. A required field with the ID “email” is needed so you can reply.", "optiokit-product-configurator")));
    panel.appendChild(row(textField(__("Submit button", "optiokit-product-configurator"), order, "submitLabel", { placeholder: (cfg.i18n && cfg.i18n.submit) || TEXTS_EN.submit })));

    var types = [
      ["text", __("Text", "optiokit-product-configurator")],
      ["email", __("Email", "optiokit-product-configurator")],
      ["tel", __("Phone", "optiokit-product-configurator")],
      ["textarea", __("Long text", "optiokit-product-configurator")]
    ];
    var list = h("div", { "class": "pcfgb-fields" },
      h("div", { "class": "pcfgb-fieldrow is-head", "aria-hidden": "true" },
        h("span", { text: __("Label", "optiokit-product-configurator") }),
        h("span", { text: __("ID", "optiokit-product-configurator") }),
        h("span", { text: __("Type", "optiokit-product-configurator") }),
        h("span", { text: __("Required", "optiokit-product-configurator") }),
        h("span")));
    order.fields.forEach(function (f, i) {
      var label = h("input", { type: "text", "class": "pcfgb-input", value: f.label || "", "aria-label": __("Label", "optiokit-product-configurator") });
      var id = h("input", { type: "text", "class": "pcfgb-input is-mono", value: f.id || "", spellcheck: "false", "aria-label": __("ID", "optiokit-product-configurator") });
      label.addEventListener("input", function () {
        f.label = label.value;
        if (isAuto(f)) {
          var taken = {};
          order.fields.forEach(function (x) { if (x !== f) taken[x.id] = true; });
          f.id = uniqueId(slug(label.value).replace(/-/g, "_") || "field", taken);
          id.value = f.id;
        }
        changed(false);
      });
      id.addEventListener("change", function () {
        var next = slug(id.value).replace(/-/g, "_");
        var clash = order.fields.some(function (x) { return x !== f && x.id === next; });
        if (!next || clash) { id.value = f.id; return; }
        unmarkAuto(f);
        f.id = next;
        id.value = next;
        changed(false);
      });
      var type = h("select", { "class": "pcfgb-input", "aria-label": __("Type", "optiokit-product-configurator") });
      types.forEach(function (t) { type.appendChild(h("option", { value: t[0], text: t[1], selected: (f.type || "text") === t[0] })); });
      type.addEventListener("change", function () { f.type = type.value; changed(false); });
      var req = h("input", { type: "checkbox", checked: !!f.required, "aria-label": __("Required", "optiokit-product-configurator") });
      req.addEventListener("change", function () {
        if (req.checked) f.required = true; else delete f.required;
        changed(false);
      });
      list.appendChild(h("div", { "class": "pcfgb-fieldrow" }, label, id, type, h("span", { "class": "pcfgb-center" }, req),
        h("span", { "class": "pcfgb-entry__actions" },
          iconButton("↑", __("Move up", "optiokit-product-configurator"), function () { move(order.fields, i, -1); changed(true); }, i === 0),
          iconButton("↓", __("Move down", "optiokit-product-configurator"), function () { move(order.fields, i, 1); changed(true); }, i === order.fields.length - 1),
          iconButton("✕", __("Delete field", "optiokit-product-configurator"), function () { order.fields.splice(i, 1); changed(true); }))));
    });
    panel.appendChild(list);
    panel.appendChild(h("button", {
      type: "button", "class": "button pcfgb-add", text: "+ " + __("Add field", "optiokit-product-configurator"),
      onclick: function () {
        var taken = {};
        order.fields.forEach(function (x) { taken[x.id] = true; });
        var f = { id: uniqueId("field", taken), label: __("New field", "optiokit-product-configurator"), type: "text" };
        markAuto(f);
        order.fields.push(f);
        changed(true);
      }
    }));
  }

  /* --------------------------------------------------------- texts tab */

  function renderTexts(panel) {
    panel.appendChild(intro(__("Every word the configurator shows. Empty fields fall back to English.", "optiokit-product-configurator")));
    function fill(pack, name) {
      return h("button", {
        type: "button", "class": "button", text: name,
        onclick: function () {
          if (!window.confirm(__("Replace all texts below?", "optiokit-product-configurator"))) return;
          Object.keys(pack).forEach(function (k) {
            if (pack[k]) cfg.i18n[k] = pack[k]; else delete cfg.i18n[k];
          });
          changed(true);
        }
      });
    }
    panel.appendChild(h("p", { "class": "pcfgb-fill" },
      h("span", { text: __("Fill in:", "optiokit-product-configurator") + " " }), fill(TEXTS_EN, "English"), " ", fill(TEXTS_DE, "Deutsch")));
    textFields().forEach(function (tf) {
      var long = tf[0] === "successBody";
      panel.appendChild(textField(tf[1], cfg.i18n, tf[0], { placeholder: TEXTS_EN[tf[0]] || "", multiline: long, rows: 2, wide: true }));
    });
  }

  // the selection currently shown in a preview instance (kept across a
  // preview rebuild)
  function snapshot(inst) {
    var snap = { select: [] };
    inst.getState().selections.forEach(function (s) {
      snap.select.push(s.optionId);
    });
    return snap;
  }


  /* --------------------------------------------------------- pro tab */

  // where to get Pro: BOOT.proUrl (empty until the store is live)
  function renderProTab(panel) {
    var features = [
      __("Photo layers & colour masks — any colour from one product photo, no render per variant", "optiokit-product-configurator"),
      __("Free colour picker on any option (“paint to sample”)", "optiokit-product-configurator"),
      __("Colour palettes with photo swatches — customers see your reference, the order gets the manufacturer’s name", "optiokit-product-configurator"),
      __("Camera views per step, with a crossfade between angles", "optiokit-product-configurator"),
      __("Net prices with a VAT breakdown in the summary, the order and the email", "optiokit-product-configurator"),
      __("Presets — ready-made “signature editions” behind a button on any page", "optiokit-product-configurator")
    ];
    panel.appendChild(h("div", { "class": "pcfgb-upsell" },
      h("p", { "class": "pcfgb-upsell__head" },
        h("span", { "class": "pcfgb-pro-badge", text: "PRO" }), " ",
        h("strong", { text: __("Do more with OptioKit Pro", "optiokit-product-configurator") })),
      h("ul", { "class": "pcfgb-upsell__list" }, features.map(function (f) { return h("li", { text: f }); })),
      BOOT.proUrl ? h("p", null, h("a", { "class": "button button-primary", href: BOOT.proUrl, target: "_blank", rel: "noopener", text: __("Get Pro", "optiokit-product-configurator") })) : null));
  }

  /* --------------------------------------------------------- json tab */

  function applyJson() {
    if (!els.json) return true;
    var parsed;
    try {
      parsed = JSON.parse(els.json.value);
      if (!isObj(parsed)) throw new Error(__("The definition must be a JSON object.", "optiokit-product-configurator"));
    } catch (e) {
      els.jsonErr.textContent = __("Invalid JSON:", "optiokit-product-configurator") + " " + e.message;
      return false;
    }
    cfg = normalize(parsed);
    brokenRaw = null;
    brokenError = "";
    jsonDirty = false;
    renderTabs();
    changed(true);
    return true;
  }

  function renderJson(panel) {
    panel.appendChild(intro(__("The complete definition. Edit it directly if you like — Apply brings your changes into the builder. Values the builder has no fields for (such as SVG variables) are kept; every value is checked and cleaned when you save.", "optiokit-product-configurator")));
    var ta = h("textarea", {
      "class": "pcfgb-input is-mono pcfgb-json", rows: "28", spellcheck: "false",
      value: brokenRaw !== null ? brokenRaw : JSON.stringify(cfg, null, 2)
    });
    ta.addEventListener("input", function () { jsonDirty = true; dirty = true; });
    els.json = ta;
    els.jsonErr = h("p", { "class": "pcfgb-field__error", text: brokenRaw !== null ? __("The saved definition is not valid JSON:", "optiokit-product-configurator") + " " + brokenError : "" });
    panel.appendChild(ta);
    panel.appendChild(els.jsonErr);
    panel.appendChild(h("p", { "class": "pcfgb-json-actions" },
      h("button", { type: "button", "class": "button button-primary", text: __("Apply", "optiokit-product-configurator"), onclick: applyJson }),
      " ",
      h("button", {
        type: "button", "class": "button", text: __("Format", "optiokit-product-configurator"),
        onclick: function () {
          try { ta.value = JSON.stringify(JSON.parse(ta.value), null, 2); els.jsonErr.textContent = ""; }
          catch (e) { els.jsonErr.textContent = __("Invalid JSON:", "optiokit-product-configurator") + " " + e.message; }
        }
      }),
      " ",
      BOOT.example ? h("button", {
        type: "button", "class": "button", text: __("Load example", "optiokit-product-configurator"),
        onclick: function () {
          if (!window.confirm(__("Replace the whole definition with the example?", "optiokit-product-configurator"))) return;
          ta.value = JSON.stringify(BOOT.example, null, 2);
          jsonDirty = true;
          applyJson();
        }
      }) : null));
  }

  /* --------------------------------------------------------- validation */

  function validate() {
    var errors = [];
    var warns = [];
    if (cfg) {
      var seen = {};
      eachOption(function (o) {
        if (seen[o.id]) errors.push(sprintf(__("Two options share the ID “%s”.", "optiokit-product-configurator"), o.id));
        seen[o.id] = true;
      });
      eachOption(function (o) {
        var name = o.label || o.id;
        ["requires", "excludes"].forEach(function (k) {
          (o[k] || []).forEach(function (id) {
            if (!seen[id]) errors.push(sprintf(__("“%1$s” has a rule pointing to a deleted option (%2$s).", "optiokit-product-configurator"), name, id));
          });
        });
        (o.requires || []).forEach(function (id) {
          if ((o.excludes || []).indexOf(id) !== -1) errors.push(sprintf(__("“%s” both requires and excludes the same option.", "optiokit-product-configurator"), name));
        });
      });
      contentSteps().forEach(function (s) {
        if (!(s.groups || []).length) warns.push(sprintf(__("The step “%s” has no option groups yet.", "optiokit-product-configurator"), s.label || s.id));
        (s.groups || []).forEach(function (g) {
          if (!(g.options || []).length) warns.push(sprintf(__("The group “%s” has no options yet.", "optiokit-product-configurator"), g.label || g.id));
        });
      });
      if (!contentSteps().length) warns.push(__("Add at least one step with options.", "optiokit-product-configurator"));
      var email = cfg.order.fields.some(function (f) { return f.id === "email" && f.required; });
      if (!email) errors.push(__("The order form needs a required field with the ID “email” — orders without it are rejected.", "optiokit-product-configurator"));
      if ((cfg.preview.type || "image") === "image" && !cfg.preview.image) {
        var anyImage = false;
        eachOption(function (o) { if (o.previewImage) anyImage = true; });
        if (!anyImage) warns.push(__("No preview image yet — add one on the Product & preview tab.", "optiokit-product-configurator"));
      }
    }

    var box = els.issues;
    box.innerHTML = "";
    if (!cfg) {
      box.className = "pcfgb-issues is-error";
      box.appendChild(h("p", { text: __("Fix the JSON below to use the visual builder. Invalid JSON is not saved; the last valid version stays in use.", "optiokit-product-configurator") }));
      return;
    }
    function uniq(list) { return list.filter(function (x, i) { return list.indexOf(x) === i; }); }
    errors = uniq(errors);
    warns = uniq(warns);
    if (!errors.length && !warns.length) {
      box.className = "pcfgb-issues is-ok";
      box.appendChild(h("p", { text: "✓ " + __("No problems found.", "optiokit-product-configurator") }));
      return;
    }
    box.className = "pcfgb-issues " + (errors.length ? "is-error" : "is-warn");
    var details = h("details", { open: errors.length ? true : null },
      h("summary", { text: errors.length
        ? sprintf(errors.length === 1 ? __("%d problem to fix", "optiokit-product-configurator") : __("%d problems to fix", "optiokit-product-configurator"), errors.length) +
          (warns.length ? " · " + sprintf(__("%d hints", "optiokit-product-configurator"), warns.length) : "")
        : sprintf(warns.length === 1 ? __("%d hint", "optiokit-product-configurator") : __("%d hints", "optiokit-product-configurator"), warns.length) }));
    var ul = h("ul");
    errors.forEach(function (m) { ul.appendChild(h("li", { "class": "is-error", text: m })); });
    warns.forEach(function (m) { ul.appendChild(h("li", { text: m })); });
    details.appendChild(ul);
    box.appendChild(details);
  }

  /* --------------------------------------------------------- live preview */

  function makeFrame() {
    if (!BOOT.coreJs || !BOOT.coreCss) {
      showPreviewError(__("Preview unavailable: engine files not found.", "optiokit-product-configurator"));
      return;
    }
    var f = document.createElement("iframe");
    f.className = "pcfgb-frame";
    f.title = __("Live preview", "optiokit-product-configurator");
    f.addEventListener("load", function () {
      preview.win = f.contentWindow;
      renderPreview();
    });
    f.srcdoc = '<!doctype html><html><head><meta charset="utf-8">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<link rel="stylesheet" href="' + escAttr(BOOT.coreCss) + '">' +
      "<style>html,body{margin:0;background:#141414}</style></head>" +
      '<body><div id="m"></div><script src="' + escAttr(BOOT.coreJs) + '"><\/script></body></html>';
    els.frameWrap.appendChild(f);
    preview.frame = f;
    layoutFrame();
    window.addEventListener("resize", layoutFrame);
    if (typeof ResizeObserver !== "undefined") new ResizeObserver(layoutFrame).observe(els.frameWrap);
  }

  // the iframe renders at a real device width and is scaled to fit the pane,
  // so the engine's own breakpoints decide desktop vs. mobile layout
  function layoutFrame() {
    var f = preview.frame;
    if (!f) return;
    var w = els.frameWrap.clientWidth;
    var ht = els.frameWrap.clientHeight;
    if (!w || !ht) return;
    var base = preview.mode === "mobile" ? 390 : 1280;
    var s = Math.min(1, w / base);
    f.style.width = base + "px";
    f.style.height = Math.round(ht / s) + "px";
    f.style.transform = "scale(" + s + ")";
    f.style.left = Math.max(0, Math.round((w - base * s) / 2)) + "px";
  }

  function schedulePreview() {
    clearTimeout(preview.timer);
    preview.timer = setTimeout(renderPreview, 250);
  }

  function showPreviewError(msg) {
    els.previewError.textContent = msg;
    els.previewError.hidden = !msg;
  }

  // re-apply a snapshot to a fresh preview instance
  function restoreSelection(inst, keep) {
    var want = {};
    keep.select.forEach(function (id) { want[id] = true; });
    inst.getState().selections.forEach(function (s) {
      if (!want[s.optionId]) inst.select(s.optionId); // toggles add-ons off
    });
    inst.selectAll(keep.select);
    inst.update();
  }

  function renderPreview() {
    var win = preview.win;
    if (!win || !win.OptioKit || !cfg) return;
    var doc = win.document;
    var old = doc.getElementById("m");
    if (!old) return;
    // keep what the user clicked in the preview while they edit; until they
    // click, the preview follows the definition's defaults
    var keep = null;
    if (preview.touched && preview.inst) {
      try { keep = snapshot(preview.inst); } catch (e) { keep = null; }
    }
    var y = win.scrollY || 0;
    var mount = doc.createElement("div");
    mount.id = "m";
    old.parentNode.replaceChild(mount, old);
    try {
      var def = clone(cfg);
      var inst = win.OptioKit.create(mount, def, {
        submitOrder: function () { return new win.Promise(function (r) { win.setTimeout(r, 400); }); }
      });
      if (keep) restoreSelection(inst, keep);
      inst.on("change", function () { preview.touched = true; });
      preview.inst = inst;
      showPreviewError("");
      win.scrollTo(0, y);
    } catch (e) {
      preview.inst = null;
      showPreviewError(__("The preview cannot show this definition yet:", "optiokit-product-configurator") + " " + e.message);
    }
  }

  /* --------------------------------------------------------- boot */

  function init() {
    var root = document.getElementById("pcfg-builder");
    field = document.getElementById("optiokit_config");
    if (!root || !field) return;
    form = field.form;
    field.hidden = true; // the builder takes over; the textarea is the no-JS fallback

    var raw = field.value.trim();
    if (!raw) {
      cfg = normalize(starter());
      syncField();
    } else {
      try {
        var parsed = JSON.parse(raw);
        if (!isObj(parsed)) throw new Error(__("The definition must be a JSON object.", "optiokit-product-configurator"));
        cfg = normalize(parsed);
      } catch (e) {
        cfg = null;
        brokenRaw = raw;
        brokenError = e.message;
        activeTab = "json";
      }
    }

    buildShell(root);
    renderTabs();
    renderPanel();
    validate();
    makeFrame();

    if (form) {
      form.addEventListener("submit", function (e) {
        if (jsonDirty) {
          if (!applyJson()) {
            e.preventDefault();
            activeTab = "json";
            renderTabs();
            window.alert(__("The JSON has an error — fix it or undo your edit before saving.", "optiokit-product-configurator"));
            return;
          }
        }
        if (!cfg && brokenRaw !== null && els.json) field.value = els.json.value;
        dirty = false;
      });
    }
    window.addEventListener("beforeunload", function (e) {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = "";
    });

    // small hook for tests and host scripts
    window.PCFGBuilder = {
      getConfig: function () { return cfg; },
      getPreview: function () { return preview.inst; }
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
