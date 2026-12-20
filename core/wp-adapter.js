/*!
 * WordPress adapter for the OptioKit core engine.
 *
 * Finds every .pcfg-wp mount rendered by the shortcode, parses its JSON
 * definition (data-pcfg-config) and connects the core engine to the plugin's REST endpoint.
 * This file is the only WordPress-specific piece of frontend code — porting
 * to another platform means writing an equivalent small adapter.
 */
(function () {
  "use strict";

  function boot(mount) {
    // the definition comes as JSON in data-pcfg-config (escaped by the shortcode)
    if (!mount.dataset.pcfgConfig || typeof OptioKit === "undefined") return;

    var config;
    try {
      config = JSON.parse(mount.dataset.pcfgConfig);
    } catch (e) {
      return;
    }

    var endpoint = mount.dataset.pcfgEndpoint;
    var nonce = mount.dataset.pcfgNonce;
    var productId = parseInt(mount.dataset.pcfgProduct, 10);

    var instance = OptioKit.create(mount, config, {
      submitOrder: function (payload) {
        payload.productId = productId;
        return fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-WP-Nonce": nonce
          },
          body: JSON.stringify(payload)
        }).then(function (response) {
          if (!response.ok) {
            return response.json().catch(function () { return {}; }).then(function (body) {
              throw new Error(body.message || "Request failed");
            });
          }
          return response.json();
        });
      }
    });
    instances[productId] = instance;
    if (!first) first = instance;
  }

  // public handle for theme / host scripts: OptioKitWP.instances[id]
  var instances = {};
  var first = null;
  window.OptioKitWP = { instances: instances };


  function init() {
    document.querySelectorAll(".pcfg-wp").forEach(boot);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
