<?php
/**
 * Registers the configurable product and order post types.
 *
 * @package OptioKit
 */

defined( 'ABSPATH' ) || exit;

class OPTIOKIT_Post_Types {

	const PRODUCT = 'optiokit_product';
	const ORDER   = 'optiokit_order';

	public static function init() {
		add_action( 'init', array( __CLASS__, 'register' ) );
	}

	public static function register() {
		register_post_type(
			self::PRODUCT,
			array(
				'labels'       => array(
					'name'          => __( 'Configurators', 'optiokit-product-configurator' ),
					'singular_name' => __( 'Configurator', 'optiokit-product-configurator' ),
					'add_new_item'  => __( 'Add Configurator', 'optiokit-product-configurator' ),
					'edit_item'     => __( 'Edit Configurator', 'optiokit-product-configurator' ),
				),
				'public'       => false,
				'show_ui'      => true,
				'show_in_menu' => true,
				'menu_icon'    => 'dashicons-screenoptions',
				'supports'     => array( 'title' ),
			)
		);

		register_post_type(
			self::ORDER,
			array(
				'labels'       => array(
					'name'          => __( 'Configurator Orders', 'optiokit-product-configurator' ),
					'singular_name' => __( 'Order', 'optiokit-product-configurator' ),
				),
				'public'       => false,
				'show_ui'      => true,
				'show_in_menu' => 'edit.php?post_type=' . self::PRODUCT,
				'supports'     => array( 'title' ),
				'capabilities' => array( 'create_posts' => 'do_not_allow' ),
				'map_meta_cap' => true,
			)
		);
	}

	public static function activate() {
		self::register();
		flush_rewrite_rules();
	}

	/**
	 * Returns the decoded configurator definition for a product, or null.
	 * This is what the site renders and what orders are priced from; the
	 * `optiokit_config` filter may adjust it (the edit screen reads the raw meta).
	 */
	public static function get_config( $product_id ) {
		$raw = get_post_meta( $product_id, '_optiokit_config', true );
		if ( empty( $raw ) ) {
			return null;
		}
		$config = json_decode( $raw, true );
		if ( ! is_array( $config ) ) {
			return null;
		}

		return (array) apply_filters( 'optiokit_config', $config, (int) $product_id );
	}
}
