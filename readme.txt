=== OptioKit – Product Configurator ===
Contributors: chriskatzer
Tags: product configurator, configurator, product options, quote form, order form
Requires at least: 6.0
Tested up to: 7.2
Requires PHP: 7.4
Stable tag: 1.3.2
License: GPLv2 or later
License URI: https://www.gnu.org/licenses/gpl-2.0.html

Let customers build their version of your product step by step, with a live preview, prices, option rules and an order form.

== Description ==

OptioKit lets customers build their version of your product step
by step: they pick options, watch the preview change, see the price update,
and send you the finished configuration with an order or quote form.

You build the configurator in a visual editor in your admin, with a live
preview next to it at real desktop and phone sizes. No code, no external
service, no account: everything runs in your WordPress.

Everything described below is free and fully functional.

= Highlights =

* Visual builder with live desktop and mobile preview
* Steps, option groups, cards or colour swatches, single or multiple choice
* Per-option prices, discounts and "price on request"
* Rules: an option can require or exclude other options
* Image preview (one picture per option) or an SVG template
* Order form with your own fields; orders are saved in WordPress and emailed
  to you, with Reply-To set to the customer
* Prices and option rules are checked again on the server, so a customer
  can never submit their own prices or skip a required option
* Every text editable, with English and German packs
* Embed anywhere with a shortcode

= OptioKit Pro =

OptioKit Pro is a separate plugin that adds photo layers with
colour masks (any colour from one product photo), a free colour picker and
colour palettes with photo swatches, camera views per step, net prices with a
VAT breakdown, and presets ("signature editions"). It is not required — this
free plugin is complete on its own. The Pro tab in the builder lists what it
adds.

== Installation ==

1. Upload the plugin folder to /wp-content/plugins/, or install the zip via
   Plugins → Add New → Upload Plugin.
2. Activate OptioKit – Product Configurator.
3. Go to Configurators → Add Configurator. The builder opens with a small
   starter product.
4. Save, then add the configurator to any page with the shortcode shown in
   the Embedding box: [optiokit id="123"]

== Frequently Asked Questions ==

= Does it take payments? =

No. Customers send their configuration as an order or quote request; you get
it by email and under Configurators → Configurator Orders.

= Where are my images stored? =

In your own media library. The plugin uses no third-party service.

= Can I edit the definition by hand? =

Yes. The JSON tab shows the complete definition. Values the builder has no
fields for are kept. Every value is checked and cleaned when you save, and
invalid JSON is not saved.

== Screenshots ==

1. The configurator on a product page: customers pick options, and the picture and price change with each choice.
2. The summary lists every choice with its price, followed by your order form.
3. The visual builder: steps, option groups and options on the left, a live preview on the right.
4. Set up the order form and check the configurator at phone size before you publish.
5. Every order request is saved under Configurator Orders and emailed to you.

== Changelog ==

= 1.3.2 =
* Product definitions are validated when saved: every value is checked
  against what its field may hold (IDs, text, numbers, colours, image
  URLs, SVG template). Invalid JSON is no longer saved.

= 1.3.1 =
* Stricter validation of order submissions: only the fields of the
  product's order form are accepted, cleaned by type, with required
  fields enforced.
* Code cleanup.

= 1.3.0 =
* First public release: visual builder with live preview, image and SVG
  previews, option rules, prices, order form and email notifications.
