/*!
 * OptioKit — product configurator engine
 *
 * Platform-agnostic, dependency-free. The host platform (WordPress plugin,
 * Shopify app, plain HTML page, …) provides a mount element, a product
 * definition (JSON) and a `submitOrder` hook. Everything else — rendering,
 * selection state, pricing, dependency rules, preview, order form — lives here.
 *
 * Usage:
 *   const instance = OptioKit.create(element, config, {
 *     submitOrder: async (payload) => { ... }   // return to signal success
 *   });
 *
 * Public instance API (keep stable — adapters and host pages rely on it):
 *   instance.on("change" | "order", fn)
 *   instance.getState()                 selections and the total
 *   instance.select(optionId)           same as a click (toggles add-ons)
 *   instance.reset()                    back to the definition's defaults
 *   instance.scrollToStep(stepId)
 *
 * UMD-style export: window.OptioKit in browsers, module.exports in CJS.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.OptioKit = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DEFAULT_I18N = {
    included: "Included",
    from: "From",
    total: "Total",
    basePrice: "Base price",
    orderCta: "Review & order",
    submit: "Submit order",
    submitting: "Submitting…",
    successTitle: "Thank you!",
    successBody: "Your order has been received. We will contact you shortly.",
    requiredField: "This field is required.",
    invalidEmail: "Please enter a valid email address.",
    requiresNote: "Requires: {items}",
    submitError: "Something went wrong. Please try again.",
    priceHint: ""
  };

  var CHECK_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12.5 9.5 18 20 6"/></svg>';

  /* ------------------------------------------------------------ helpers */

  function el(tag, className, attrs) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === "text") node.textContent = attrs[k];
        else if (k === "html") node.innerHTML = attrs[k];
        else node.setAttribute(k, attrs[k]);
      });
    }
    return node;
  }

  function assign(target) {
    for (var i = 1; i < arguments.length; i++) {
      var src = arguments[i];
      if (src) Object.keys(src).forEach(function (k) { target[k] = src[k]; });
    }
    return target;
  }

  function escAttr(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/'/g, "&#39;")
      .replace(/`/g, "&#96;");
  }

  // fills {{name}} placeholders in an svg template; values are escaped, so
  // they can't close an attribute or open a tag
  function fillTemplate(template, vars) {
    var out = template;
    Object.keys(vars).forEach(function (key) {
      out = out.split("{{" + key + "}}").join(escAttr(vars[key] == null ? "" : vars[key]));
    });
    return out;
  }

  // the same svg template is painted into several places (stage + inline
  // previews, maybe several configurators): suffix every id and its
  // references, otherwise url(#pattern) resolves to the first copy in the
  // document — which may sit in a hidden stage and then paints nothing
  function scopeSvgIds(svg, suffix) {
    var ids = [];
    svg.replace(/\sid="([^"]+)"/g, function (m, id) { ids.push(id); return m; });
    ids.forEach(function (id) {
      var safe = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      svg = svg
        .replace(new RegExp('(\\sid=")' + safe + '"', "g"), "$1" + id + "-" + suffix + '"')
        .replace(new RegExp("url\\(#" + safe + "\\)", "g"), "url(#" + id + "-" + suffix + ")")
        .replace(new RegExp('(href=")#' + safe + '"', "g"), "$1#" + id + "-" + suffix + '"');
    });
    return svg;
  }

  /* ------------------------------------------------------------ engine */

  var instanceCount = 0;

  function Configurator(mount, config, hooks) {
    this.uid = "pcfg" + (++instanceCount); // keeps element ids unique per page
    this.mount = mount;
    this.config = config;
    this.hooks = hooks || {};
    this.i18n = assign({}, DEFAULT_I18N, config.i18n);
    this.locale = (config.product && config.product.locale) || "en-US";
    this.currency = (config.product && config.product.currency) || "USD";
    this.fmt = new Intl.NumberFormat(this.locale, {
      style: "currency",
      currency: this.currency,
      maximumFractionDigits: 0
    });

    // selection state: groupId -> array of optionIds
    this.selection = {};
    this.optionIndex = {}; // optionId -> { option, group, step }
    this.groupIndex = {};  // groupId -> group
    this.listeners = {};

    this.indexConfig();
    this.applyDefaults();
    this.render();
    this.update();
  }

  Configurator.prototype.on = function (event, fn) {
    (this.listeners[event] = this.listeners[event] || []).push(fn);
    return this;
  };

  Configurator.prototype.emit = function (event, data) {
    (this.listeners[event] || []).forEach(function (fn) { fn(data); });
  };

  Configurator.prototype.eachGroup = function (fn) {
    var self = this;
    (self.config.steps || []).forEach(function (step) {
      (step.groups || []).forEach(function (group) { fn(group, step); });
    });
  };

  Configurator.prototype.indexConfig = function () {
    var self = this;
    this.eachGroup(function (group, step) {
      self.groupIndex[group.id] = group;
      self.selection[group.id] = [];
      (group.options || []).forEach(function (option) {
        self.optionIndex[option.id] = { option: option, group: group, step: step };
      });
    });
  };

  Configurator.prototype.applyDefaults = function () {
    var self = this;
    this.eachGroup(function (group) {
      (group.options || []).forEach(function (option) {
        if (option.default) self.selection[group.id].push(option.id);
      });
      // single-select groups must have a selection
      if (!group.multiple && group.options && group.options.length &&
          self.selection[group.id].length === 0) {
        self.selection[group.id].push(group.options[0].id);
      }
    });
    this.settle(); // defaults that contradict the rules are put right here too
  };

  /* --------------------------------------------------- selection & rules */

  Configurator.prototype.isSelected = function (optionId) {
    var entry = this.optionIndex[optionId];
    if (!entry) return false;
    return this.selection[entry.group.id].indexOf(optionId) !== -1;
  };

  Configurator.prototype.select = function (optionId) {
    if (!this.toggle(optionId)) return;
    this.update();
    this.emit("change", this.getState());
  };

  // selection change without re-render; returns false when nothing changed.
  // Keeps the selection consistent — every single-choice group holds one
  // option, no selected option is excluded by another, every selected
  // option's `requires` are selected. The server rejects orders that break
  // these rules (OPTIOKIT_Rest::rule_violation), so the two must stay in step.
  Configurator.prototype.toggle = function (optionId) {
    var entry = this.optionIndex[optionId];
    if (!entry) return false;
    var group = entry.group;
    var current = this.selection[group.id];
    var adding = current.indexOf(optionId) === -1;

    if (adding && this.isBlocked(optionId)) return false; // greyed out: not selectable

    if (group.multiple) {
      if (adding) current.push(optionId);
      else current.splice(current.indexOf(optionId), 1);
    } else {
      if (!adding) return false;
      this.selection[group.id] = [optionId];
    }

    if (adding) this.enforceRules(entry.option);
    this.settle();
    return true;
  };

  // select several options as if clicked; repeats while it makes progress,
  // since an option may only become selectable once a later one replaced a
  // default that excluded it
  Configurator.prototype.selectAll = function (ids) {
    var self = this;
    for (var pass = 0; pass <= ids.length; pass++) {
      var progress = false;
      ids.forEach(function (id) {
        if (!self.isSelected(id) && self.toggle(id)) progress = true;
      });
      if (!progress) return;
    }
  };

  Configurator.prototype.addOption = function (entry) {
    if (this.isSelected(entry.option.id)) return;
    if (entry.group.multiple) this.selection[entry.group.id].push(entry.option.id);
    else this.selection[entry.group.id] = [entry.option.id];
  };

  Configurator.prototype.removeOption = function (optionId) {
    var entry = this.optionIndex[optionId];
    if (!entry) return;
    var arr = this.selection[entry.group.id];
    var i = arr.indexOf(optionId);
    if (i !== -1) arr.splice(i, 1);
  };

  Configurator.prototype.requiresMet = function (option) {
    var self = this;
    return (option.requires || []).every(function (id) {
      return !self.optionIndex[id] || self.isSelected(id);
    });
  };

  // repairs what a change left behind: options whose requirements are gone
  // are dropped, and a single-choice group that lost its option falls back to
  // its default (or the first option that fits). Bounded, so a definition
  // with contradictory rules cannot hang the page.
  Configurator.prototype.settle = function () {
    var self = this;
    for (var pass = 0; pass < 20; pass++) {
      var changed = false;
      this.getSelectedEntries().forEach(function (entry) {
        if (!self.requiresMet(entry.option)) {
          self.removeOption(entry.option.id);
          changed = true;
        }
      });
      this.eachGroup(function (group) {
        var options = group.options || [];
        if (group.multiple || !options.length || self.selection[group.id].length) return;
        var fits = function (o) { return !self.isBlocked(o.id) && self.requiresMet(o); };
        var pick = null;
        options.some(function (o) { if (o["default"] && fits(o)) { pick = o; return true; } return false; });
        if (!pick) options.some(function (o) { if (fits(o)) { pick = o; return true; } return false; });
        self.selection[group.id] = [(pick || options[0]).id];
        changed = true;
      });
      if (!changed) return;
    }
  };

  /* ------------------------------------------------------- public API */

  // back to the definition's defaults
  Configurator.prototype.reset = function () {
    this.indexConfig();
    this.applyDefaults();
    this.update();
    this.emit("change", this.getState());
  };


  // auto-select required options, deselect excluded ones (car-configurator style
  // codes). The latest choice wins: whatever blocks an option it needs is
  // deselected to make room.
  Configurator.prototype.enforceRules = function (option, seen) {
    var self = this;
    seen = seen || {};
    if (seen[option.id]) return;
    seen[option.id] = true;
    (option.requires || []).forEach(function (reqId) {
      var entry = self.optionIndex[reqId];
      if (!entry) return;
      if (!self.isSelected(reqId)) {
        self.getSelectedEntries().forEach(function (sel) {
          if ((sel.option.excludes || []).indexOf(reqId) !== -1) self.removeOption(sel.option.id);
        });
        self.addOption(entry);
      }
      self.enforceRules(entry.option, seen);
    });
    (option.excludes || []).forEach(function (exId) { self.removeOption(exId); });
  };

  // an option is blocked if any currently selected option excludes it
  Configurator.prototype.isBlocked = function (optionId) {
    var self = this;
    var blocked = false;
    Object.keys(this.selection).forEach(function (groupId) {
      self.selection[groupId].forEach(function (selId) {
        var sel = self.optionIndex[selId];
        if (sel && (sel.option.excludes || []).indexOf(optionId) !== -1) blocked = true;
      });
    });
    return blocked;
  };

  /* ------------------------------------------------------------- pricing */

  Configurator.prototype.getSelectedEntries = function () {
    var self = this;
    var out = [];
    this.eachGroup(function (group) {
      self.selection[group.id].forEach(function (optionId) {
        var entry = self.optionIndex[optionId];
        if (entry) out.push(entry);
      });
    });
    return out;
  };

  // base price plus the prices of the selected options
  Configurator.prototype.getSum = function () {
    var base = (this.config.product && this.config.product.basePrice) || 0;
    return this.getSelectedEntries().reduce(function (sum, entry) {
      return sum + (entry.option.price || 0);
    }, base);
  };

  // what the customer pays
  Configurator.prototype.getTotal = function () {
    return this.getSum();
  };


  Configurator.prototype.formatPrice = function (value) {
    return this.fmt.format(value);
  };

  Configurator.prototype.priceLabel = function (option) {
    if (option.requestPrice) return this.i18n.requestPrice || this.i18n.included;
    if (!option.price) return this.i18n.included;
    return (option.price > 0 ? "+ " : "− ") +
      this.formatPrice(Math.abs(option.price));
  };

  Configurator.prototype.getState = function () {
    var self = this;
    var state = {
      product: this.config.product,
      total: this.getTotal(),
      selections: this.getSelectedEntries().map(function (entry) {
        var row = {
          groupId: entry.group.id,
          group: entry.group.label,
          optionId: entry.option.id,
          option: entry.option.label,
          price: entry.option.price || 0,
          sku: entry.option.sku || entry.option.id,
          requestPrice: !!entry.option.requestPrice
        };
        return row;
      })
    };
    return state;
  };

  /* ------------------------------------------------------------ rendering */

  Configurator.prototype.render = function () {
    var self = this;
    var cfg = this.config;
    this.mount.innerHTML = "";
    this.mount.classList.add("pcfg");

    var layout = el("div", "pcfg__layout");

    /* stage */
    var stage = el("div", "pcfg__stage");
    var head = el("div", "pcfg__stage-head");
    if (cfg.product.kicker) head.appendChild(el("p", "pcfg__kicker", { text: cfg.product.kicker }));
    head.appendChild(el("h2", "pcfg__product-name", { text: cfg.product.name }));
    stage.appendChild(head);
    this.canvas = el("div", "pcfg__stage-canvas");
    stage.appendChild(this.canvas);
    this.caption = el("p", "pcfg__stage-caption");
    stage.appendChild(this.caption);
    layout.appendChild(stage);

    /* panel */
    var panel = el("div", "pcfg__panel");
    this.stepsNav = el("nav", "pcfg__steps-nav", { "aria-label": "Configuration steps" });
    panel.appendChild(this.stepsNav);
    this.sectionsWrap = el("div", "pcfg__sections");
    panel.appendChild(this.sectionsWrap);
    layout.appendChild(panel);

    this.mount.appendChild(layout);

    this.sectionEls = {};
    (cfg.steps || []).forEach(function (step) {
      var tab = el("button", "pcfg__step-tab", { type: "button", text: step.label });
      tab.addEventListener("click", function () {
        self.scrollToStep(step.id);
      });
      tab.dataset.step = step.id;
      self.stepsNav.appendChild(tab);

      var section = el("section", "pcfg__section");
      section.dataset.step = step.id;
      // inline preview shown above each step on small screens (the sticky
      // stage is hidden there); it mirrors the main preview live
      section.appendChild(el("div", "pcfg__section-preview", { "aria-hidden": "true" }));
      section.appendChild(el("h3", "pcfg__section-title", { text: step.label }));
      if (step.description) {
        section.appendChild(el("p", "pcfg__section-desc", { text: step.description }));
      }

      if (step.type === "summary") {
        self.summarySection = section;
        self.renderSummary(section);
      } else {
        (step.groups || []).forEach(function (group) {
          section.appendChild(self.renderGroup(group));
        });
      }

      self.sectionsWrap.appendChild(section);
      self.sectionEls[step.id] = section;
    });

    /* sticky price bar */
    var bar = el("div", "pcfg__bar");
    var priceBox = el("div", "pcfg__bar-price");
    this.totalEl = el("span", "pcfg__bar-total", { "aria-live": "polite" });
    priceBox.appendChild(this.totalEl);
    if (this.i18n.priceHint) {
      priceBox.appendChild(el("span", "pcfg__bar-hint", { text: this.i18n.priceHint }));
    }
    bar.appendChild(priceBox);
    var cta = el("button", "pcfg__bar-cta", { type: "button", text: this.i18n.orderCta });
    cta.addEventListener("click", function () {
      var steps = self.config.steps || [];
      var last = steps[steps.length - 1];
      if (last) self.scrollToStep(last.id);
    });
    bar.appendChild(cta);
    this.mount.appendChild(bar);

    this.activeStepId = (cfg.steps && cfg.steps[0] && cfg.steps[0].id) || null;
    this.setupScrollSpy();
    this.schedulePreload();
  };

  Configurator.prototype.renderGroup = function (group) {
    var self = this;
    var wrap = el("div", "pcfg__group");
    var label = el("div", "pcfg__group-label");
    label.appendChild(el("span", "", { text: group.label }));
    var selectedEl = el("span", "pcfg__group-selected");
    label.appendChild(selectedEl);
    wrap.appendChild(label);
    wrap.dataset.group = group.id;
    wrap._selectedEl = selectedEl;

    var isSwatch = group.type === "swatch";
    var container = el(
      "div",
      isSwatch
        ? "pcfg__swatches"
        : "pcfg__cards" + (group.columns === 2 ? " pcfg__cards--two" : ""),
      { role: group.multiple ? "group" : "radiogroup", "aria-label": group.label }
    );

    (group.options || []).forEach(function (option) {
      container.appendChild(
        isSwatch ? self.renderSwatch(group, option) : self.renderCard(group, option)
      );
    });

    wrap.appendChild(container);
    return wrap;
  };

  Configurator.prototype.renderSwatch = function (group, option) {
    var self = this;
    var btn = el("button", "pcfg__swatch", {
      type: "button",
      role: "radio",
      title: option.label + " · " + this.priceLabel(option),
      "aria-label": option.label + ", " + this.priceLabel(option)
    });
    btn.style.background = option.swatch || option.hex || "#ccc";
    btn.dataset.option = option.id;
    btn.addEventListener("click", function () { self.select(option.id); });
    return btn;
  };


  Configurator.prototype.renderCard = function (group, option) {
    var self = this;
    var isAddon = !!group.multiple;
    var cardClass = "pcfg__card" + (isAddon ? " pcfg__card--addon" : "");
    var cardRole = isAddon ? "checkbox" : "radio";
    var btn = el("button", cardClass, { type: "button", role: cardRole });
    btn.dataset.option = option.id;

    var check = el("span", "pcfg__card-check", { html: CHECK_SVG, "aria-hidden": "true" });
    var body = el("span", "pcfg__card-body");
    var row = el("span", "pcfg__card-row");
    row.appendChild(el("span", "pcfg__card-title", { text: option.label }));
    row.appendChild(el("span", "pcfg__card-price", { text: this.priceLabel(option) }));
    body.appendChild(row);
    if (option.description) {
      body.appendChild(el("span", "pcfg__card-desc", { text: option.description }));
    }
    if (option.requires && option.requires.length) {
      var names = option.requires.map(function (id) {
        var entry = self.optionIndex[id];
        return entry ? entry.option.label : id;
      }).join(", ");
      body.appendChild(el("span", "pcfg__card-note", {
        text: this.i18n.requiresNote.replace("{items}", names)
      }));
    }

    if (isAddon) {
      btn.appendChild(check);
      btn.appendChild(body);
    } else {
      row.appendChild(check);
      btn.appendChild(body);
    }

    btn.addEventListener("click", function () { self.select(option.id); });
    return btn;
  };

  /* ------------------------------------------------------------- summary */

  Configurator.prototype.renderSummary = function (section) {
    var self = this;
    this.summaryList = el("dl", "pcfg__summary-list");
    section.appendChild(this.summaryList);

    // the price totals live in their own boxed panel for emphasis
    this.summaryTotals = el("dl", "pcfg__totals");
    section.appendChild(this.summaryTotals);


    var orderCfg = this.config.order || {};
    var form = el("form", "pcfg__form", { novalidate: "novalidate" });
    this.formFields = [];

    (orderCfg.fields || []).forEach(function (field) {
      var fieldWrap = el("div", "pcfg__field");
      var id = self.uid + "-f-" + field.id;
      fieldWrap.appendChild(el("label", "", { for: id, text: field.label }));
      var input = field.type === "textarea"
        ? el("textarea", "", { id: id, rows: "3" })
        : el("input", "", { id: id, type: field.type || "text" });
      if (field.autocomplete) input.setAttribute("autocomplete", field.autocomplete);
      fieldWrap.appendChild(input);
      fieldWrap.appendChild(el("p", "pcfg__field-error"));
      form.appendChild(fieldWrap);
      self.formFields.push({ def: field, input: input, wrap: fieldWrap });
    });

    var submit = el("button", "pcfg__submit", {
      type: "submit",
      text: orderCfg.submitLabel || this.i18n.submit
    });
    form.appendChild(submit);
    this.formStatus = el("p", "pcfg__form-status", { "aria-live": "polite" });
    form.appendChild(this.formStatus);
    this.submitBtn = submit;
    this.form = form;
    section.appendChild(form);

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      self.submit();
    });
  };

  Configurator.prototype.updateSummary = function () {
    if (!this.summaryList) return;
    var self = this;
    this.summaryList.innerHTML = "";
    if (this.summaryTotals) this.summaryTotals.innerHTML = "";

    function row(target, label, value, extraClass) {
      var item = el("div", "pcfg__summary-item" + (extraClass ? " " + extraClass : ""));
      item.appendChild(el("dt", "", { text: label }));
      item.appendChild(el("dd", "", { text: value }));
      target.appendChild(item);
    }

    row(this.summaryList, this.i18n.basePrice, this.formatPrice(this.config.product.basePrice || 0));
    this.getSelectedEntries().forEach(function (entry) {
      var label = entry.group.label + " · " + entry.option.label;
      var value = entry.option.requestPrice
        ? (self.i18n.requestPrice || self.i18n.included)
        : (entry.option.price ? self.priceLabel(entry.option) : self.i18n.included);
      row(self.summaryList, label, value);
    });

    // the running totals get their own boxed panel
    var totals = this.summaryTotals || this.summaryList;
    row(totals, this.i18n.total, this.formatPrice(this.getTotal()), "pcfg__summary-item--total");
  };

  Configurator.prototype.validateForm = function () {
    var self = this;
    var ok = true;
    this.formFields.forEach(function (f) {
      var value = f.input.value.trim();
      var error = "";
      if (f.def.required && !value) error = self.i18n.requiredField;
      else if (value && (f.def.type === "email") && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        error = self.i18n.invalidEmail;
      }
      f.wrap.classList.toggle("has-error", !!error);
      f.wrap.querySelector(".pcfg__field-error").textContent = error;
      if (error) ok = false;
    });
    return ok;
  };

  Configurator.prototype.submit = function () {
    var self = this;
    if (!this.validateForm()) return;

    var payload = assign(this.getState(), {
      customer: this.formFields.reduce(function (acc, f) {
        acc[f.def.id] = f.input.value.trim();
        return acc;
      }, {}),
      submittedAt: new Date().toISOString()
    });

    var submitFn = this.hooks.submitOrder || function () { return Promise.resolve(); };
    this.submitBtn.disabled = true;
    this.submitBtn.textContent = this.i18n.submitting;
    this.formStatus.classList.remove("is-error");
    this.formStatus.textContent = "";

    Promise.resolve()
      .then(function () { return submitFn(payload); })
      .then(function () {
        var success = el("div", "pcfg__success");
        success.appendChild(el("h3", "", { text: self.i18n.successTitle }));
        success.appendChild(el("p", "", { text: self.i18n.successBody }));
        self.form.replaceWith(success);
        self.emit("order", payload);
      })
      .catch(function (err) {
        self.submitBtn.disabled = false;
        self.submitBtn.textContent = (self.config.order && self.config.order.submitLabel) || self.i18n.submit;
        self.formStatus.classList.add("is-error");
        self.formStatus.textContent = (err && err.message) || self.i18n.submitError;
      });
  };

  /* -------------------------------------------------------------- preview */




  /* ------------------------------------------------------ picture loading */

  // Every picture an option can show is fetched in the background once the
  // configurator is up (the current view first), and a click swaps new
  // pictures in only when they're loaded and decoded: the stage changes in
  // one go, never blank or half-changed. Shared by all configurators on a page.
  var imageCache = {};                                  // url -> { img, promise, ready }

  function fetchImage(url) {
    var c = imageCache[url];
    if (c) return c.promise;
    c = imageCache[url] = { ready: false };
    // kept: a loaded <img> holds the file in the browser's memory cache, so
    // a later swap never goes back to the server
    var img = c.img = new Image();
    c.promise = new Promise(function (resolve) {
      img.onload = img.onerror = function () {          // a missing picture never holds the others up
        c.ready = true;
        resolve();
      };
    });
    img.src = url;
    return c.promise;
  }

  // loaded and decoded, ready to show without a blank frame
  function readyImages(urls) {
    return Promise.all(urls.map(function (url) {
      return fetchImage(url).then(function () {
        var img = imageCache[url].img;
        return img.decode && img.naturalWidth ? img.decode().then(null, function () {}) : null;
      });
    }));
  }

  // background fetching, a few at a time: a click's own pictures still find
  // a free connection (many hosts serve HTTP/1.1, six connections at most)
  var preloadQueue = [];
  var preloading = 0;
  function preloadImages(urls) {
    urls.forEach(function (url) {
      if (!imageCache[url] && preloadQueue.indexOf(url) === -1) preloadQueue.push(url);
    });
    while (preloading < 3 && preloadQueue.length) {
      var url = preloadQueue.shift();
      if (imageCache[url]) continue;
      preloading++;
      fetchImage(url).then(function () {
        preloading--;
        preloadImages([]);
      });
    }
  }

  var IMAGE_FILE = /\.(webp|avif|png|jpe?g|gif|svg)(\?|#|$)/i;

  Configurator.prototype.schedulePreload = function () {
    var self = this;
    var go = function () { preloadImages(self.previewUrls()); };
    // after the first pictures: they get the connections first
    setTimeout(function () {
      if (window.requestIdleCallback) window.requestIdleCallback(go, { timeout: 2000 });
      else go();
    }, 800);
  };

  // every picture the preview can show, the current view's first
  Configurator.prototype.previewUrls = function () {
    var preview = this.config.preview || {};
    var urls = [];
    var add = function (u) {
      if (typeof u === "string" && IMAGE_FILE.test(u) && urls.indexOf(u) === -1) urls.push(u);
    };
    var options = [];
    (this.config.steps || []).forEach(function (step) {
      (step.groups || []).forEach(function (g) {
        (g.options || []).forEach(function (o) { options.push(o); });
      });
    });
    add(preview.image);
    options.forEach(function (o) { add(o.previewImage); });
    return urls;
  };

  Configurator.prototype.updatePreview = function () {
    var preview = this.config.preview || {};
    var entries = this.getSelectedEntries();
    var vars = {};
    var image = preview.image || null;
    var captionParts = [];

    var self = this;
    entries.forEach(function (entry) {
      var o = entry.option;
      if (o.previewVars) assign(vars, o.previewVars);
      if (o.previewImage) image = o.previewImage;
      if (entry.group.caption) captionParts.push(o.label);
    });

    this.caption.textContent = captionParts.join(" · ");
    var uid = this.uid;
    var scopeFor = function (stepId) { return uid + "-" + String(stepId).replace(/[^\w-]/g, "_"); };

    if (preview.type === "svg" && preview.svg) {
      var svg = fillTemplate(preview.svg, assign({}, preview.defaults, vars));
      this.canvas.innerHTML = scopeSvgIds(svg, uid + "s");
      this.paintInlinePreviews(function (stepId) {
        return scopeSvgIds(svg, scopeFor(stepId));
      });
    } else if (image) {
      this.showImage(image);
      this.paintInlinePreviews(function () {
        return '<img src="' + escAttr(image) + '" alt="">';
      });
    }
  };

  // shows a picture on the stage; the current one stays until the new one
  // has loaded, so a click never flashes an empty stage
  Configurator.prototype.showImage = function (src) {
    var self = this;
    var currentImg = this.canvas.querySelector("img");
    var alt = this.config.product.name;
    var canvas = this.canvas;
    if (!currentImg) {
      canvas.appendChild(el("img", "", { src: src, alt: alt }));
    } else if (currentImg.getAttribute("src") === src) {
      this._wantSrc = src;
    } else if (this._wantSrc !== src) {
      this._wantSrc = src;
      readyImages([src]).then(function () {
        if (self._wantSrc !== src) return;            // another click came first
        var img = canvas.querySelector("img");
        if (img) img.setAttribute("src", src);
        else canvas.appendChild(el("img", "", { src: src, alt: alt }));
      });
    }
  };

  // svg / image modes: mirror the preview into each section's inline preview
  // (the only preview visible on small screens); htmlFor(stepId) gives the
  // markup for one section.
  Configurator.prototype.paintInlinePreviews = function (htmlFor) {
    var self = this;
    Object.keys(this.sectionEls || {}).forEach(function (id) {
      var inline = self.sectionEls[id].querySelector(".pcfg__section-preview");
      if (!inline) return;
      var html = htmlFor(id);
      if (inline._html !== html) {
        inline.innerHTML = html;
        inline._html = html;
      }
    });
  };


  /* ------------------------------------------------------- update cycle */

  Configurator.prototype.update = function () {
    var self = this;

    // option states
    this.mount.querySelectorAll("[data-option]").forEach(function (node) {
      var id = node.dataset.option;
      var selected = self.isSelected(id);
      var blocked = !selected && self.isBlocked(id);
      node.classList.toggle("is-selected", selected);
      node.classList.toggle("is-disabled", blocked);
      node.setAttribute("aria-checked", selected ? "true" : "false");
      if (blocked) node.setAttribute("aria-disabled", "true");
      else node.removeAttribute("aria-disabled");
    });

    // group "selected" captions
    this.mount.querySelectorAll("[data-group]").forEach(function (node) {
      var group = self.groupIndex[node.dataset.group];
      if (!group || !node._selectedEl) return;
      var labels = self.selection[group.id].map(function (id) {
        var entry = self.optionIndex[id];
        return entry ? entry.option.label : id;
      });
      node._selectedEl.textContent = labels.join(", ");
    });

    // price bar: what the customer pays
    var formatted = this.formatPrice(this.getTotal());
    if (this.totalEl.textContent !== formatted) {
      this.totalEl.textContent = formatted;
      this.totalEl.classList.remove("is-updated");
      void this.totalEl.offsetWidth; // restart animation
      this.totalEl.classList.add("is-updated");
    }

    this.updatePreview();
    this.updateSummary();
  };

  /* ---------------------------------------------------------- navigation */

  // nearest scrollable ancestor, or null when the window scrolls the page
  function pcfgScrollParent(node) {
    var p = node && node.parentElement;
    while (p) {
      var oy = getComputedStyle(p).overflowY;
      if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight) return p;
      p = p.parentElement;
    }
    return null;
  }

  Configurator.prototype.scrollToStep = function (stepId) {
    var section = this.sectionEls[stepId];
    if (!section) return;
    // the step bar sticks below the site's own sticky header (--pcfg-sticky-top),
    // so the section lands below both
    var navH = this.stepsNav.getBoundingClientRect().height +
      (parseFloat(getComputedStyle(this.stepsNav).top) || 0);
    var scroller = pcfgScrollParent(this.mount);
    if (scroller) {
      var top = section.getBoundingClientRect().top - scroller.getBoundingClientRect().top +
        scroller.scrollTop - navH - 8;
      scroller.scrollTo({ top: top, behavior: "smooth" });
    } else {
      window.scrollTo({
        top: section.getBoundingClientRect().top + window.pageYOffset - navH - 8,
        behavior: "smooth"
      });
    }
  };

  Configurator.prototype.setupScrollSpy = function () {
    var self = this;
    // the step bar gets a shadow (.is-stuck) once it sticks: the panel's top
    // has scrolled above the bar's sticky position. Checked once per frame.
    var nav = this.stepsNav, stuckQueued = false;
    var checkStuck = function () {
      stuckQueued = false;
      var at = parseFloat(getComputedStyle(nav).top) || 0;
      var panel = nav.parentElement;
      var stuck = !!panel && panel.getBoundingClientRect().top < at - 0.5 &&
        nav.getBoundingClientRect().top <= at + 0.5;
      nav.classList.toggle("is-stuck", stuck);
    };
    document.addEventListener("scroll", function () {
      if (stuckQueued) return;
      stuckQueued = true;
      requestAnimationFrame(checkStuck);
    }, { passive: true, capture: true });
    checkStuck();
    if (typeof IntersectionObserver === "undefined") return;
    var visible = {};
    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          visible[entry.target.dataset.step] = entry.isIntersecting;
        });
        // activate the topmost intersecting section (document order)
        var stepId = null;
        (self.config.steps || []).some(function (step) {
          if (visible[step.id]) { stepId = step.id; return true; }
          return false;
        });
        if (!stepId) return;
        self.stepsNav.querySelectorAll(".pcfg__step-tab").forEach(function (tab) {
          var active = tab.dataset.step === stepId;
          tab.classList.toggle("is-active", active);
          if (active) {
            // keep the active tab visible by scrolling only the nav bar
            // horizontally — never the page/container vertically (that caused
            // the embedded viewer to jump to the top while scrolling)
            var nav = self.stepsNav;
            if (nav.scrollWidth > nav.clientWidth) {
              nav.scrollTo({
                left: Math.max(0, tab.offsetLeft - (nav.clientWidth - tab.clientWidth) / 2),
                behavior: "smooth"
              });
            }
          }
        });
        if (stepId !== self.activeStepId) {
          self.activeStepId = stepId;
          self.updatePreview();
        }
      },
      { rootMargin: "-20% 0px -70% 0px" }
    );
    Object.keys(this.sectionEls).forEach(function (id) {
      observer.observe(self.sectionEls[id]);
    });
    // activate first tab initially
    var first = this.stepsNav.querySelector(".pcfg__step-tab");
    if (first) first.classList.add("is-active");
  };

  /* -------------------------------------------------------------- export */

  return {
    create: function (mount, config, hooks) {
      return new Configurator(mount, config, hooks);
    },
    version: "1.2.0"
  };
});
