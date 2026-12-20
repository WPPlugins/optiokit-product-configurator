<?php
/**
 * Admin UI: visual builder (admin/builder.js) on the configurator post type,
 * shortcode helper, and readable columns for incoming orders.
 *
 * The builder edits the JSON definition held in the #optiokit_config textarea —
 * that textarea is what gets saved, and it stays usable without JavaScript.
 *
 * @package OptioKit
 */

defined( 'ABSPATH' ) || exit;

class OPTIOKIT_Admin {

	public static function init() {
		add_action( 'add_meta_boxes', array( __CLASS__, 'add_meta_boxes' ) );
		add_action( 'save_post_' . OPTIOKIT_Post_Types::PRODUCT, array( __CLASS__, 'save_config' ) );
		add_action( 'admin_notices', array( __CLASS__, 'json_error_notice' ) );
		add_action( 'admin_enqueue_scripts', array( __CLASS__, 'enqueue_builder' ) );

		// the builder needs the full width: single-column edit screen
		add_filter( 'get_user_option_screen_layout_' . OPTIOKIT_Post_Types::PRODUCT, array( __CLASS__, 'one_column' ) );

		add_filter( 'manage_' . OPTIOKIT_Post_Types::ORDER . '_posts_columns', array( __CLASS__, 'order_columns' ) );
		add_action( 'manage_' . OPTIOKIT_Post_Types::ORDER . '_posts_custom_column', array( __CLASS__, 'order_column_content' ), 10, 2 );
	}

	public static function add_meta_boxes() {
		add_meta_box(
			'pcfg-config',
			__( 'Configurator', 'optiokit-product-configurator' ),
			array( __CLASS__, 'render_config_box' ),
			OPTIOKIT_Post_Types::PRODUCT
		);
		add_meta_box(
			'pcfg-usage',
			__( 'Embedding', 'optiokit-product-configurator' ),
			array( __CLASS__, 'render_usage_box' ),
			OPTIOKIT_Post_Types::PRODUCT,
			'side'
		);
		add_meta_box(
			'pcfg-order',
			__( 'Order Details', 'optiokit-product-configurator' ),
			array( __CLASS__, 'render_order_box' ),
			OPTIOKIT_Post_Types::ORDER
		);
	}

	public static function one_column() {
		return 1;
	}

	public static function enqueue_builder( $hook ) {
		if ( 'post.php' !== $hook && 'post-new.php' !== $hook ) {
			return;
		}
		$screen = get_current_screen();
		if ( ! $screen || OPTIOKIT_Post_Types::PRODUCT !== $screen->post_type ) {
			return;
		}

		wp_enqueue_media();
		wp_enqueue_style( 'pcfg-builder', OPTIOKIT_PLUGIN_URL . 'admin/builder.css', array(), OPTIOKIT_VERSION );
		wp_enqueue_script( 'pcfg-builder', OPTIOKIT_PLUGIN_URL . 'admin/builder.js', array( 'wp-i18n' ), OPTIOKIT_VERSION, true );
		wp_set_script_translations( 'pcfg-builder', 'optiokit-product-configurator' );

		$post    = get_post();
		$title   = ( $post && 'auto-draft' !== $post->post_status ) ? $post->post_title : '';
		$example = self::sample( 'free' );

		$data = array(
			// the live preview loads the real engine into an iframe
			'coreCss'    => add_query_arg( 'ver', OPTIOKIT_VERSION, OPTIOKIT_PLUGIN_URL . 'core/configurator.css' ),
			'coreJs'     => add_query_arg( 'ver', OPTIOKIT_VERSION, OPTIOKIT_PLUGIN_URL . 'core/configurator.js' ),
			'example'    => $example,
			'lang'       => substr( get_user_locale(), 0, 2 ),
			'title'      => $title,
			'edition'    => 'free',
			'proUrl'     => self::pro_url(),
		);

		wp_localize_script( 'pcfg-builder', 'OPTIOKIT_BUILDER', apply_filters( 'optiokit_builder_data', $data ) );
	}

	/**
	 * A sample configurator from samples/<edition>/sample.json, the same file
	 * the public demo pages use. Its pictures ship with the plugin and are
	 * written as {{assets}}img/…, which becomes the URL of that folder here.
	 *
	 * @return array|null
	 */
	public static function sample( $edition ) {
		$dir  = 'samples/' . sanitize_key( $edition ) . '/';
		$file = OPTIOKIT_PLUGIN_DIR . $dir . 'sample.json';
		if ( ! is_readable( $file ) ) {
			return null;
		}
		$sample = wp_json_file_decode( $file, array( 'associative' => true ) );
		if ( ! is_array( $sample ) ) {
			return null;
		}
		$assets = esc_url_raw( OPTIOKIT_PLUGIN_URL . $dir );
		array_walk_recursive(
			$sample,
			function ( &$value ) use ( $assets ) {
				if ( is_string( $value ) ) {
					$value = str_replace( '{{assets}}', $assets, $value );
				}
			}
		);

		return $sample;
	}

	/**
	 * Where to get Pro. Empty until the store is live; the builder hides the
	 * button then. The Pro plugin points this at its checkout.
	 */
	public static function pro_url() {
		return (string) apply_filters( 'optiokit_pro_url', OPTIOKIT_PRO_URL );
	}

	public static function render_config_box( $post ) {
		wp_nonce_field( 'optiokit_save_config', 'optiokit_nonce' );
		$raw = get_post_meta( $post->ID, '_optiokit_config', true );
		?>
		<div id="pcfg-builder" class="pcfgb-loading">
			<noscript><p><?php esc_html_e( 'The visual builder needs JavaScript. You can still edit the definition as JSON below.', 'optiokit-product-configurator' ); ?></p></noscript>
		</div>
		<textarea name="optiokit_config" id="optiokit_config" rows="24" style="width:100%;font-family:monospace;font-size:13px;"
			aria-label="<?php esc_attr_e( 'Product definition (JSON)', 'optiokit-product-configurator' ); ?>"><?php echo esc_textarea( $raw ); ?></textarea>
		<?php
	}

	public static function render_usage_box( $post ) {
		?>
		<p><?php esc_html_e( 'Add the configurator to any page or post with this shortcode:', 'optiokit-product-configurator' ); ?></p>
		<code>[optiokit id="<?php echo esc_html( $post->ID ); ?>"]</code>
		<p class="description" style="margin-top:8px;">
			<?php esc_html_e( 'Orders arrive under “Configurator Orders” and are also emailed to the site admin address.', 'optiokit-product-configurator' ); ?>
		</p>
		<?php
	}

	public static function render_order_box( $post ) {
		$customer   = (array) get_post_meta( $post->ID, '_optiokit_customer', true );
		$selections = (array) get_post_meta( $post->ID, '_optiokit_selections', true );
		$total      = get_post_meta( $post->ID, '_optiokit_total', true );

		echo '<h4>' . esc_html__( 'Customer', 'optiokit-product-configurator' ) . '</h4><ul>';
		foreach ( $customer as $key => $value ) {
			if ( '' !== $value ) {
				echo '<li><strong>' . esc_html( ucfirst( $key ) ) . ':</strong> ' . esc_html( $value ) . '</li>';
			}
		}
		echo '</ul><h4>' . esc_html__( 'Configuration', 'optiokit-product-configurator' ) . '</h4><ul>';
		foreach ( $selections as $row ) {
			if ( ! is_array( $row ) || ! isset( $row['group'], $row['option'] ) ) {
				continue;
			}
			echo '<li>';
			echo esc_html( OPTIOKIT_Rest::selection_line( $row ) ) . ' <code>' . esc_html( $row['sku'] ?? '' ) . '</code></li>';
		}
		echo '</ul>';

		$totals   = get_post_meta( $post->ID, '_optiokit_totals', true );
		$currency = is_array( $totals ) && ! empty( $totals['currency'] ) ? ' ' . $totals['currency'] : '';
		echo '<p><strong>' . esc_html__( 'Total:', 'optiokit-product-configurator' ) . '</strong> ' . esc_html( number_format_i18n( (float) $total, 2 ) . $currency ) . '</p>';
	}

	public static function save_config( $post_id ) {
		if ( ! isset( $_POST['optiokit_nonce'] ) || ! wp_verify_nonce( sanitize_key( $_POST['optiokit_nonce'] ), 'optiokit_save_config' ) ) {
			return;
		}
		if ( defined( 'DOING_AUTOSAVE' ) && DOING_AUTOSAVE ) {
			return;
		}
		if ( ! current_user_can( 'edit_post', $post_id ) || ! isset( $_POST['optiokit_config'] ) ) {
			return;
		}

		$config = self::sanitize_config_input( wp_unslash( $_POST['optiokit_config'] ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- sanitize_config_input() validates the JSON and sanitizes every value by its type.

		// A definition that was emptied out is removed.
		if ( null === $config ) {
			delete_post_meta( $post_id, '_optiokit_config' );
			return;
		}

		// Not valid JSON: nothing is stored, the last valid definition stays.
		// (The builder refuses to submit invalid JSON, so this is a rare case.)
		if ( false === $config ) {
			set_transient( 'optiokit_invalid_json_' . get_current_user_id(), (int) $post_id, MINUTE_IN_SECONDS );
			return;
		}

		delete_post_meta( $post_id, '_optiokit_config_invalid' );
		update_post_meta( $post_id, '_optiokit_config', wp_slash( wp_json_encode( $config, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES ) ) );
	}

	/**
	 * Validates and sanitizes the submitted product definition, a JSON object.
	 *
	 * @param mixed $input Unslashed value of $_POST['optiokit_config'].
	 * @return array|false|null The sanitized definition; false when the input
	 *                          is not a valid JSON object; null when empty.
	 */
	public static function sanitize_config_input( $input ) {
		if ( ! is_string( $input ) || '' === trim( $input ) ) {
			return null;
		}
		$decoded = json_decode( $input, true );
		if ( ! is_array( $decoded ) || wp_is_numeric_array( $decoded ) ) {
			return false;
		}

		return self::sanitize_config( $decoded );
	}

	/**
	 * Sanitizes a decoded definition. Every value is checked against what its
	 * key may hold: IDs, plain text, numbers, booleans, colours, URLs, a fixed
	 * list of words, or the SVG template (limited to SVG drawing elements).
	 * Object keys are reduced to ID characters.
	 *
	 * @param mixed $value Decoded JSON value.
	 * @param array $path  Keys leading to the value; list indexes are skipped.
	 * @return mixed
	 */
	public static function sanitize_config( $value, array $path = array() ) {
		if ( count( $path ) > 12 ) {
			return null;
		}
		if ( is_array( $value ) ) {
			$clean = array();
			if ( wp_is_numeric_array( $value ) ) {
				foreach ( $value as $item ) {
					$clean[] = self::sanitize_config( $item, $path );
				}
				return $clean;
			}
			foreach ( $value as $k => $v ) {
				$name = self::clean_id( (string) $k );
				if ( '' !== $name ) {
					$clean[ $name ] = self::sanitize_config( $v, array_merge( $path, array( $name ) ) );
				}
			}
			return $clean;
		}

		return self::sanitize_config_value( $value, $path );
	}

	/**
	 * Sanitizes one scalar value of the definition by its key.
	 *
	 * @param mixed $value Scalar from the decoded JSON.
	 * @param array $path  Keys leading to the value.
	 * @return mixed
	 */
	private static function sanitize_config_value( $value, array $path ) {
		if ( null !== $value && ! is_scalar( $value ) ) {
			return null;
		}
		$depth  = count( $path );
		$key    = $depth ? (string) $path[ $depth - 1 ] : '';
		$parent = $depth > 1 ? (string) $path[ $depth - 2 ] : '';
		$top    = $depth ? (string) $path[0] : '';


		// Texts shown to buyers.
		if ( 'i18n' === $parent ) {
			$long = array( 'successBody' );
			return in_array( $key, $long, true ) ? self::clean_text( $value, true ) : self::clean_text( $value );
		}

		// Values filled into the preview: numbers, colours, file URLs, or
		// short plain words for the SVG template.
		$asset_maps = array( 'defaults', 'previewVars' );
		if ( in_array( $parent, $asset_maps, true ) ) {
			return self::clean_asset( $value );
		}

		switch ( $key ) {
			case 'id':
			case 'requires':
			case 'excludes':
				return self::clean_id( $value );

			case 'preview':
				return self::clean_id( $value );

			case 'type':
				$types = array(
					'steps'   => array( 'summary' ),
					'groups'  => array( 'cards', 'swatch' ),
					'preview' => array( 'image', 'svg', 'layers' ),
					'fields'  => array( 'text', 'email', 'tel', 'textarea' ),
				);
				$fallback = array(
					'steps'   => '',
					'groups'  => 'cards',
					'preview' => 'image',
					'fields'  => 'text',
				);
				$allowed  = isset( $types[ $parent ] ) ? $types[ $parent ] : array();
				return in_array( $value, $allowed, true ) ? $value : ( isset( $fallback[ $parent ] ) ? $fallback[ $parent ] : '' );

			case 'price':
				// may be negative: an option can lower the price
				return is_numeric( $value ) ? 0 + $value : 0;

			case 'basePrice':
				return self::clean_number( $value, 0 );

			case 'columns':
			case 'w':
			case 'h':
				return absint( $value );

			case 'required':
			case 'multiple':
			case 'caption':
			case 'requestPrice':
				return rest_sanitize_boolean( $value );

			case 'default':
				return rest_sanitize_boolean( $value );

			case 'swatch':
			case 'hex':
				return self::clean_color( $value );

			case 'image':
			case 'previewImage':
			case 'base':
				return self::clean_url( $value );

			case 'svg':
				return self::clean_svg( $value );

			case 'currency':
				$code = strtoupper( (string) $value );
				return preg_match( '/^[A-Z]{3}$/', $code ) ? $code : 'EUR';

			case 'locale':
				return preg_match( '/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/', (string) $value ) ? (string) $value : 'en-US';

			case 'autocomplete':
				return substr( preg_replace( '/[^a-z0-9 -]/', '', strtolower( (string) $value ) ), 0, 60 );

			case 'description':
				return self::clean_text( $value, true );
		}

		// Anything else is plain text (or a URL, if it is one).
		if ( is_bool( $value ) || is_int( $value ) || is_float( $value ) || null === $value ) {
			return $value;
		}
		return preg_match( '#^(https?:)?//#i', $value ) ? self::clean_url( $value ) : self::clean_text( $value );
	}

	/**
	 * An ID: letters, digits, "-" and "_", at most 64 characters.
	 */
	private static function clean_id( $value ) {
		if ( ! is_string( $value ) && ! is_int( $value ) ) {
			return '';
		}
		return substr( preg_replace( '/[^A-Za-z0-9_-]/', '', (string) $value ), 0, 64 );
	}

	/**
	 * Plain text without tags; $long keeps line breaks.
	 */
	private static function clean_text( $value, $long = false ) {
		if ( is_int( $value ) || is_float( $value ) ) {
			return $value;
		}
		if ( ! is_string( $value ) ) {
			return '';
		}
		return $long
			? mb_substr( sanitize_textarea_field( $value ), 0, 5000 )
			: mb_substr( sanitize_text_field( $value ), 0, 500 );
	}

	/**
	 * A number of at least $min; numeric strings are converted.
	 */
	private static function clean_number( $value, $min ) {
		if ( ! is_numeric( $value ) ) {
			return $min;
		}
		$number = 0 + $value;
		return $number < $min ? $min : $number;
	}

	/**
	 * A hex colour (#rgb, #rgba, #rrggbb, #rrggbbaa), or '' when it is not one.
	 */
	private static function clean_color( $value ) {
		$value = is_string( $value ) ? trim( $value ) : '';
		return preg_match( '/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i', $value ) ? $value : '';
	}

	/**
	 * An image URL: an http(s) address, or a path / file name relative to the
	 * preview's base folder. Any other scheme (javascript:, data:) is dropped.
	 */
	private static function clean_url( $value ) {
		$value = is_string( $value ) ? trim( wp_strip_all_tags( $value ) ) : '';
		if ( '' === $value ) {
			return '';
		}
		if ( preg_match( '#^(https?:)?//#i', $value ) ) {
			return esc_url_raw( $value, array( 'http', 'https' ) );
		}
		if ( preg_match( '#^[a-z][a-z0-9+.-]*:#i', $value ) ) {
			return '';
		}
		$path = preg_replace( '#[^A-Za-z0-9._~/%+?=&\#-]#', '', str_replace( ' ', '%20', $value ) );
		return substr( $path, 0, 2048 );
	}

	/**
	 * A value filled into the preview: a number, a hex colour, an image URL,
	 * or a short plain word for the SVG template (no tags, quotes, angle
	 * brackets, backticks or ampersands, so it can't leave an attribute).
	 */
	private static function clean_asset( $value ) {
		if ( is_bool( $value ) || is_int( $value ) || is_float( $value ) || null === $value ) {
			return $value;
		}
		$value = trim( (string) $value );
		if ( '#' === substr( $value, 0, 1 ) ) {
			return self::clean_color( $value );
		}
		if ( is_numeric( $value ) ) {
			return 0 + $value;
		}
		if ( preg_match( '#^(https?:)?//|^[a-z][a-z0-9+.-]*:#i', $value ) || false !== strpos( $value, '/' ) || preg_match( '/\.(webp|png|jpe?g|gif|svg|avif)(\?.*)?$/i', $value ) ) {
			return self::clean_url( $value );
		}
		return mb_substr( str_replace( array( '"', "'", '<', '>', '`', '&' ), '', wp_strip_all_tags( $value ) ), 0, 200 );
	}

	/**
	 * The SVG preview template, limited to SVG drawing elements for everyone.
	 */
	private static function clean_svg( $value ) {
		if ( ! is_string( $value ) ) {
			return '';
		}
		// {{name}} placeholders would fail the CSS check in style="" (it
		// refuses braces), so they pass through kses as plain tokens.
		$value = preg_replace( '/\{\{([A-Za-z0-9_-]+)\}\}/', 'optiokitvar.$1.optiokitvar', $value );
		add_filter( 'safe_style_css', array( __CLASS__, 'svg_style_properties' ) );
		$clean = wp_kses( $value, self::svg_tags() );
		remove_filter( 'safe_style_css', array( __CLASS__, 'svg_style_properties' ) );
		return preg_replace( '/optiokitvar\.([A-Za-z0-9_-]+)\.optiokitvar/', '{{$1}}', $clean );
	}

	/**
	 * Lets style="" in the SVG template keep SVG paint properties.
	 *
	 * @param string[] $properties CSS properties wp_kses() allows.
	 * @return string[]
	 */
	public static function svg_style_properties( $properties ) {
		return array_merge(
			(array) $properties,
			array(
				'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
				'stroke-linejoin', 'stroke-dasharray', 'stop-color', 'stop-opacity', 'opacity', 'mix-blend-mode',
			)
		);
	}

	/**
	 * SVG elements and attributes allowed in a preview template.
	 *
	 * @return array
	 */
	private static function svg_tags() {
		$attrs = array_fill_keys(
			array(
				'id', 'class', 'style', 'transform', 'opacity', 'fill', 'fill-opacity', 'fill-rule', 'clip-rule',
				'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
				'stroke-miterlimit', 'clip-path', 'mask', 'filter', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy',
				'r', 'rx', 'ry', 'width', 'height', 'd', 'points', 'viewbox', 'preserveaspectratio', 'xmlns',
				'xmlns:xlink', 'href', 'xlink:href', 'offset', 'stop-color', 'stop-opacity', 'gradientunits',
				'gradienttransform', 'patternunits', 'patterncontentunits', 'patterntransform', 'fx', 'fy',
				'text-anchor', 'font-size', 'font-family', 'font-weight', 'dx', 'dy', 'stddeviation',
				'in', 'in2', 'result', 'mode', 'operator', 'values', 'flood-color', 'flood-opacity',
				'mix-blend-mode', 'role', 'aria-hidden', 'aria-label',
			),
			true
		);
		$tags  = array(
			'svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline',
			'polygon', 'text', 'tspan', 'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask',
			'pattern', 'symbol', 'use', 'image', 'filter', 'fegaussianblur', 'feoffset', 'feblend', 'femerge',
			'femergenode', 'fecolormatrix', 'feflood', 'fecomposite',
		);

		return array_fill_keys( $tags, $attrs );
	}

	public static function json_error_notice() {
		$screen = get_current_screen();
		if ( ! $screen || OPTIOKIT_Post_Types::PRODUCT !== $screen->post_type || 'post' !== $screen->base ) {
			return;
		}
		$key = 'optiokit_invalid_json_' . get_current_user_id();
		if ( get_transient( $key ) ) {
			delete_transient( $key );
			echo '<div class="notice notice-error"><p>' .
				esc_html__( 'OptioKit: the definition was not saved because it is not valid JSON. The last valid version is still in use.', 'optiokit-product-configurator' ) .
				'</p></div>';
		}
	}

	public static function order_columns( $columns ) {
		return array(
			'cb'            => $columns['cb'],
			'title'         => __( 'Order', 'optiokit-product-configurator' ),
			'optiokit_customer' => __( 'Customer', 'optiokit-product-configurator' ),
			'optiokit_total'    => __( 'Total', 'optiokit-product-configurator' ),
			'date'          => $columns['date'],
		);
	}

	public static function order_column_content( $column, $post_id ) {
		if ( 'optiokit_customer' === $column ) {
			$customer = (array) get_post_meta( $post_id, '_optiokit_customer', true );
			echo esc_html( trim( ( $customer['name'] ?? '' ) . ' — ' . ( $customer['email'] ?? '' ), ' —' ) );
		}
		if ( 'optiokit_total' === $column ) {
			echo esc_html( number_format_i18n( (float) get_post_meta( $post_id, '_optiokit_total', true ), 2 ) );
		}
	}
}
