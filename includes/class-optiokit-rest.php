<?php
/**
 * REST endpoint that receives submitted configurations, stores them as
 * order posts and notifies the shop owner by email.
 *
 * @package OptioKit
 */

defined( 'ABSPATH' ) || exit;

class OPTIOKIT_Rest {

	const NAMESPACE_URI = 'optiokit/v1';

	public static function init() {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
	}

	public static function register_routes() {
		register_rest_route(
			self::NAMESPACE_URI,
			'/orders',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( __CLASS__, 'create_order' ),
				'permission_callback' => '__return_true', // public order form; input is validated and sanitized below.
				'args'                => array(
					'productId'  => array(
						'required'          => true,
						'type'              => 'integer',
						'minimum'           => 1,
						'sanitize_callback' => 'absint',
						'validate_callback' => 'rest_validate_request_arg',
					),
					'customer'   => array(
						'required'          => true,
						'type'              => 'object',
						'validate_callback' => 'rest_validate_request_arg',
					),
					'selections' => array(
						'required'          => true,
						'type'              => 'array',
						'maxItems'          => 500,
						'items'             => array(
							'type'       => 'object',
							'properties' => array(
								'optionId' => array( 'type' => 'string' ),
							),
							'required'   => array( 'optionId' ),
						),
						'validate_callback' => 'rest_validate_request_arg',
					),
					'website'    => array(
						'type'              => 'string',
						'default'           => '',
						'sanitize_callback' => 'sanitize_text_field',
					),
				),
			)
		);
	}

	public static function create_order( WP_REST_Request $request ) {
		$product_id = absint( $request->get_param( 'productId' ) );
		$product    = get_post( $product_id );

		if ( ! $product || OPTIOKIT_Post_Types::PRODUCT !== $product->post_type || 'publish' !== $product->post_status ) {
			return new WP_Error( 'optiokit_invalid_product', __( 'Unknown product.', 'optiokit-product-configurator' ), array( 'status' => 404 ) );
		}

		// Honeypot: real users never fill this field.
		if ( '' !== sanitize_text_field( (string) $request->get_param( 'website' ) ) ) {
			return rest_ensure_response( array( 'ok' => true ) );
		}

		$config = OPTIOKIT_Post_Types::get_config( $product_id );
		if ( ! $config ) {
			return new WP_Error( 'optiokit_invalid_product', __( 'Unknown product.', 'optiokit-product-configurator' ), array( 'status' => 404 ) );
		}

		// only the fields the product's order form defines are accepted,
		// each sanitized for its type; required ones must be filled in
		$customer = self::sanitize_customer( (array) $request->get_param( 'customer' ), $config );
		if ( is_wp_error( $customer ) ) {
			return $customer;
		}
		if ( empty( $customer['email'] ) || ! is_email( $customer['email'] ) ) {
			return new WP_Error( 'optiokit_invalid_email', __( 'A valid email address is required.', 'optiokit-product-configurator' ), array( 'status' => 400 ) );
		}

		// Never trust the client: labels, SKUs and prices all come from the
		// stored definition. The client only supplies option ids.
		$selections = self::resolve_selections( $config, (array) $request->get_param( 'selections' ) );
		if ( empty( $selections ) ) {
			return new WP_Error( 'optiokit_empty_configuration', __( 'The configuration is empty.', 'optiokit-product-configurator' ), array( 'status' => 400 ) );
		}

		// the configurator never produces a selection that breaks the rules,
		// so one that does was tampered with (or the definition changed since
		// the page loaded) — refuse it instead of pricing it
		if ( self::rule_violation( $config, $selections ) ) {
			return new WP_Error( 'optiokit_invalid_configuration', __( 'This combination of options is not available. Please reload the page and try again.', 'optiokit-product-configurator' ), array( 'status' => 400 ) );
		}

		$totals = self::calculate_totals( $config, $selections );
		$total  = $totals['total'];

		$order_id = wp_insert_post(
			array(
				'post_type'   => OPTIOKIT_Post_Types::ORDER,
				'post_status' => 'publish',
				'post_title'  => sprintf(
					/* translators: 1: product title, 2: customer name */
					__( '%1$s — %2$s', 'optiokit-product-configurator' ),
					$product->post_title,
					$customer['name'] ? $customer['name'] : $customer['email']
				),
			),
			true
		);

		if ( is_wp_error( $order_id ) ) {
			return new WP_Error( 'optiokit_order_failed', __( 'Order could not be saved.', 'optiokit-product-configurator' ), array( 'status' => 500 ) );
		}

		update_post_meta( $order_id, '_optiokit_product_id', $product_id );
		update_post_meta( $order_id, '_optiokit_customer', wp_slash( $customer ) );
		update_post_meta( $order_id, '_optiokit_selections', wp_slash( $selections ) );
		update_post_meta( $order_id, '_optiokit_total', $total ); // what the customer saw.
		update_post_meta( $order_id, '_optiokit_totals', $totals );

		self::notify_admin( $order_id, $product, $config, $customer, $selections, $totals );

		return rest_ensure_response(
			array(
				'ok'      => true,
				'orderId' => $order_id,
			)
		);
	}

	/**
	 * Validates and sanitizes the customer's form input against the order
	 * form in the product definition: unknown keys are dropped, each value
	 * is sanitized for its field type and capped in length, and a required
	 * field that is empty rejects the order.
	 *
	 * @param array $input  The submitted customer object.
	 * @param array $config The product definition.
	 * @return array|WP_Error Field id => clean value, or an error.
	 */
	private static function sanitize_customer( array $input, array $config ) {
		$fields = (array) ( $config['order']['fields'] ?? array() );
		$clean  = array();

		foreach ( $fields as $field ) {
			if ( ! is_array( $field ) || empty( $field['id'] ) ) {
				continue;
			}
			$id  = (string) $field['id'];
			$key = sanitize_key( $id );
			$raw = isset( $input[ $id ] ) && is_scalar( $input[ $id ] ) ? (string) $input[ $id ] : '';

			switch ( (string) ( $field['type'] ?? 'text' ) ) {
				case 'email':
					$value = sanitize_email( $raw );
					break;
				case 'textarea':
					$value = sanitize_textarea_field( $raw );
					break;
				case 'tel':
					$value = preg_replace( '/[^0-9+()\/.\s-]/', '', sanitize_text_field( $raw ) );
					break;
				default:
					$value = sanitize_text_field( $raw );
			}
			$value = mb_substr( $value, 0, 'textarea' === ( $field['type'] ?? '' ) ? 5000 : 200 );

			if ( ! empty( $field['required'] ) && '' === $value ) {
				return new WP_Error(
					'optiokit_missing_field',
					/* translators: %s: form field label */
					sprintf( __( 'Please fill in: %s', 'optiokit-product-configurator' ), sanitize_text_field( (string) ( $field['label'] ?? $key ) ) ),
					array( 'status' => 400 )
				);
			}
			$clean[ $key ] = $value;
		}

		return $clean;
	}

	/**
	 * Index of every option in the definition: optionId => [ option, group ].
	 */
	private static function option_index( array $config ) {
		$index = array();
		foreach ( (array) ( $config['steps'] ?? array() ) as $step ) {
			foreach ( (array) ( $step['groups'] ?? array() ) as $group ) {
				foreach ( (array) ( $group['options'] ?? array() ) as $option ) {
					if ( isset( $option['id'] ) ) {
						$index[ (string) $option['id'] ] = array(
							'option' => $option,
							'group'  => $group,
						);
					}
				}
			}
		}

		return $index;
	}

	/**
	 * Turns the client's selection rows into trusted rows: unknown options are
	 * dropped, and label / SKU / price come from the definition. The client
	 * contributes only the option id.
	 */
	private static function resolve_selections( array $config, array $rows ) {
		$index    = self::option_index( $config );
		$clean    = array();
		$seen     = array();

		foreach ( $rows as $row ) {
			if ( ! is_array( $row ) || empty( $row['optionId'] ) || ! is_scalar( $row['optionId'] ) ) {
				continue;
			}
			$option_id = sanitize_text_field( (string) $row['optionId'] );
			if ( ! isset( $index[ $option_id ] ) || isset( $seen[ $option_id ] ) ) {
				continue;
			}
			$seen[ $option_id ] = true;

			$option = $index[ $option_id ]['option'];
			$group  = $index[ $option_id ]['group'];
			$line   = array(
				'groupId'      => sanitize_text_field( (string) ( $group['id'] ?? '' ) ),
				'group'        => sanitize_text_field( (string) ( $group['label'] ?? '' ) ),
				'optionId'     => sanitize_text_field( $option_id ),
				'option'       => sanitize_text_field( (string) ( $option['label'] ?? $option_id ) ),
				'sku'          => sanitize_text_field( (string) ( $option['sku'] ?? $option_id ) ),
				'price'        => (float) ( $option['price'] ?? 0 ),
				'requestPrice' => ! empty( $option['requestPrice'] ),
			);


			$clean[] = $line;
		}

		return $clean;
	}

	/**
	 * The rules the engine keeps (Configurator.prototype.toggle): every
	 * single-choice group holds exactly one option, no selected option is
	 * excluded by another, and every selected option's `requires` are
	 * selected (ids missing from the definition are ignored, as in the
	 * engine). Returns a short reason, or '' when the selection is valid.
	 */
	private static function rule_violation( array $config, array $selections ) {
		$index    = self::option_index( $config );
		$selected = array();
		foreach ( $selections as $row ) {
			$selected[ $row['optionId'] ] = true;
		}

		foreach ( (array) ( $config['steps'] ?? array() ) as $step ) {
			foreach ( (array) ( $step['groups'] ?? array() ) as $group ) {
				$options = (array) ( $group['options'] ?? array() );
				if ( ! empty( $group['multiple'] ) || empty( $options ) ) {
					continue;
				}
				$count = 0;
				foreach ( $options as $option ) {
					if ( isset( $option['id'] ) && isset( $selected[ (string) $option['id'] ] ) ) {
						++$count;
					}
				}
				if ( 1 !== $count ) {
					return 'single-choice group ' . ( $group['id'] ?? '?' );
				}
			}
		}

		foreach ( array_keys( $selected ) as $id ) {
			$option = $index[ $id ]['option'];
			foreach ( (array) ( $option['excludes'] ?? array() ) as $ex ) {
				if ( isset( $selected[ (string) $ex ] ) ) {
					return $id . ' excludes ' . $ex;
				}
			}
			foreach ( (array) ( $option['requires'] ?? array() ) as $req ) {
				if ( isset( $index[ (string) $req ] ) && ! isset( $selected[ (string) $req ] ) ) {
					return $id . ' requires ' . $req;
				}
			}
		}

		return '';
	}

	/**
	 * The order total from the stored definition: base price plus the price
	 * of every selected option, mirroring the engine.
	 */
	private static function calculate_totals( array $config, array $selections ) {
		$sum = (float) ( $config['product']['basePrice'] ?? 0 );
		foreach ( $selections as $row ) {
			$sum += (float) $row['price'];
		}

		$totals = array(
			'total'    => $sum,
			'currency' => (string) ( $config['product']['currency'] ?? 'EUR' ),
		);


		return $totals;
	}

	/**
	 * One human-readable line per selection, shared by the email and the
	 * admin order screen.
	 */
	public static function selection_line( array $row ) {
		$line = $row['group'] . ': ' . $row['option'];
		if ( ! empty( $row['requestPrice'] ) ) {
			$line .= ' [' . __( 'price on request', 'optiokit-product-configurator' ) . ']';
		}

		return $line;
	}

	private static function notify_admin( $order_id, $product, array $config, array $customer, array $selections, array $totals ) {
		$currency = $totals['currency'];

		$lines   = array();
		/* translators: %d: order number */
		$lines[] = sprintf( __( 'New configurator order #%d', 'optiokit-product-configurator' ), $order_id );
		/* translators: %s: product name */
		$lines[] = sprintf( __( 'Product: %s', 'optiokit-product-configurator' ), $product->post_title );
		$lines[] = '';
		foreach ( $customer as $key => $value ) {
			if ( '' !== $value ) {
				$lines[] = ucfirst( $key ) . ': ' . $value;
			}
		}
		$lines[] = '';
		$lines[] = __( 'Configuration:', 'optiokit-product-configurator' );
		foreach ( $selections as $row ) {
			$lines[] = ' - ' . self::selection_line( $row ) . ' (' . $row['sku'] . ')';
		}
		$lines[] = '';
		/* translators: 1: amount, 2: currency */
		$lines[] = sprintf( __( 'Total: %1$s %2$s', 'optiokit-product-configurator' ), number_format_i18n( $totals['total'], 2 ), $currency );
		$lines[] = admin_url( 'post.php?post=' . $order_id . '&action=edit' );

		$headers = array();
		if ( ! empty( $customer['email'] ) && is_email( $customer['email'] ) ) {
			$headers[] = 'Reply-To: ' . $customer['email'];
		}

		wp_mail(
			get_option( 'admin_email' ),
			/* translators: 1: site name, 2: product name */
			sprintf( __( '[%1$s] New order: %2$s', 'optiokit-product-configurator' ), get_bloginfo( 'name' ), $product->post_title ),
			implode( "\n", $lines ),
			$headers
		);
	}
}
