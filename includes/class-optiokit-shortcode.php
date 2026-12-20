<?php
/**
 * Frontend embedding: [optiokit id="123"] shortcode plus asset
 * loading. The core engine is platform-agnostic; wp-adapter.js wires it to
 * the WordPress REST endpoint.
 *
 * @package OptioKit
 */

defined( 'ABSPATH' ) || exit;

class OPTIOKIT_Shortcode {

	public static function init() {
		add_shortcode( 'optiokit', array( __CLASS__, 'render' ) );
		add_action( 'wp_enqueue_scripts', array( __CLASS__, 'register_assets' ) );
	}

	public static function register_assets() {
		wp_register_style(
			'pcfg-core',
			OPTIOKIT_PLUGIN_URL . 'core/configurator.css',
			array(),
			OPTIOKIT_VERSION
		);
		wp_register_script(
			'pcfg-core',
			OPTIOKIT_PLUGIN_URL . 'core/configurator.js',
			array(),
			OPTIOKIT_VERSION,
			true
		);
		wp_register_script(
			'pcfg-wp-adapter',
			OPTIOKIT_PLUGIN_URL . 'core/wp-adapter.js',
			array( 'pcfg-core' ),
			OPTIOKIT_VERSION,
			true
		);
	}

	public static function render( $atts ) {
		$atts       = shortcode_atts( array( 'id' => 0 ), $atts, 'optiokit' );
		$product_id = absint( $atts['id'] );
		$config     = $product_id ? OPTIOKIT_Post_Types::get_config( $product_id ) : null;

		if ( ! $config ) {
			return current_user_can( 'edit_posts' )
				? '<p><em>' . esc_html__( 'OptioKit: no valid configuration found for this id.', 'optiokit-product-configurator' ) . '</em></p>'
				: '';
		}

		wp_enqueue_style( 'pcfg-core' );
		wp_enqueue_script( 'pcfg-wp-adapter' );

		ob_start();
		?>
		<div class="pcfg-wp"
			data-pcfg-product="<?php echo esc_attr( $product_id ); ?>"
			data-pcfg-endpoint="<?php echo esc_url( rest_url( OPTIOKIT_Rest::NAMESPACE_URI . '/orders' ) ); ?>"
			data-pcfg-nonce="<?php echo esc_attr( wp_create_nonce( 'wp_rest' ) ); ?>"
			data-pcfg-config="<?php echo esc_attr( wp_json_encode( $config ) ); ?>"></div>
		<?php
		return ob_get_clean();
	}
}
