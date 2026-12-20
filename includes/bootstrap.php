<?php
/**
 * Shared bootstrap: loaded by both plugin main files (optiokit-product-configurator.php
 * for the free edition, optiokit-pro.php for Pro) once they have
 * defined the OPTIOKIT_* constants.
 *
 * @package OptioKit
 */

defined( 'ABSPATH' ) || exit;

// Where to get Pro: its sales page (the free builder's Pro tab links here).
if ( ! defined( 'OPTIOKIT_PRO_URL' ) ) {
	define( 'OPTIOKIT_PRO_URL', 'https://chriskatzer.com/plugins/optiokit/' );
}

require_once OPTIOKIT_PLUGIN_DIR . 'includes/class-optiokit-post-types.php';
require_once OPTIOKIT_PLUGIN_DIR . 'includes/class-optiokit-rest.php';
require_once OPTIOKIT_PLUGIN_DIR . 'includes/class-optiokit-shortcode.php';

if ( is_admin() ) {
	require_once OPTIOKIT_PLUGIN_DIR . 'admin/class-optiokit-admin.php';
	OPTIOKIT_Admin::init();
}

OPTIOKIT_Post_Types::init();
OPTIOKIT_Rest::init();
OPTIOKIT_Shortcode::init();

register_activation_hook( OPTIOKIT_PLUGIN_FILE, array( 'OPTIOKIT_Post_Types', 'activate' ) );
register_deactivation_hook( OPTIOKIT_PLUGIN_FILE, 'flush_rewrite_rules' );
