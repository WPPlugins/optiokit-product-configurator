<?php
/**
 * Plugin Name:       OptioKit – Product Configurator
 * Description:       A step-by-step product configurator with a visual builder, live preview, option rules, prices and an order form. Your pictures stay in your media library; no external service.
 * Version:           1.3.2
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            Chris Katzer
 * Author URI:        https://chriskatzer.com
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       optiokit-product-configurator
 */

defined( 'ABSPATH' ) || exit;

/* OptioKit Pro is a separate plugin that contains this whole
   plugin plus the Pro features, under the same class names. If it is already
   loaded it supersedes this one, so stand down rather than fatal on the
   redeclare. (Pro also deactivates this plugin on the next admin request.) */
if ( defined( 'OPTIOKIT_VERSION' ) ) {
	return;
}

define( 'OPTIOKIT_VERSION', '1.3.2' );
define( 'OPTIOKIT_EDITION', 'free' );
define( 'OPTIOKIT_PLUGIN_FILE', __FILE__ );
define( 'OPTIOKIT_PLUGIN_DIR', plugin_dir_path( __FILE__ ) );
define( 'OPTIOKIT_PLUGIN_URL', plugin_dir_url( __FILE__ ) );

require_once OPTIOKIT_PLUGIN_DIR . 'includes/bootstrap.php';
