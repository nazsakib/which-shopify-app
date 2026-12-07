// Shared alias tables for the Which Shopify App extension.
//
// SINGLE SOURCE OF TRUTH (review fix T6): the slug aliases previously
// duplicated in src/background/background.js (KNOWN_SLUG_ALIASES) and the
// canonical-name aliases previously duplicated in
// src/content/detector-engine.js (CANONICAL_ALIASES) are merged here.
//   - slugAliases:      handle -> canonical app slug (used by the
//                       background icon resolver).
//   - canonicalAliases: handle -> canonical display name (used by the
//                       detector engine to resolve vendor handles).
// This file must be loaded BEFORE detector-engine.js in content scripts
// (and before background.js in the service worker, which is wired by a
// separate worker). detector-engine.js reads
// globalThis.WhichShopifyAppAliases and falls back to a small built-in
// table if this file was not loaded, so it still works standalone/tests.
globalThis.WhichShopifyAppAliases = {
  slugAliases: {
    'boostly': 'boostlycart-cart-drawer-upsell',
    'boostlycart': 'boostlycart-cart-drawer-upsell',
    'cart-drawer-cart-upsell': 'boostlycart-cart-drawer-upsell',
    'cartdrawercartupsell': 'boostlycart-cart-drawer-upsell',
    'infinseo-seo-image-optimizer': 'infinseo',
    'infinseoseoimageoptimizer': 'infinseo',
    'popman': 'popman-popups-social',
    'popmanpopupssocial': 'popman-popups-social',
    'pplr': 'product-personalizer',
    'zepto': 'product-personalizer',
    'zepto-product-personalizer': 'product-personalizer',
    'sign-customizer': 'neon-sign-customizer',
    'lucky-orange': 'lucky-orange',
    'luckyorange': 'lucky-orange',
    'mailchimp': 'mailchimp',
    'perimeterx': 'perimeterx',
    'pinterest-pixel': 'pinterest',
    'pinterestpixel': 'pinterest',
    'pinterest': 'pinterest',
    'post-affiliate-pro': 'post-affiliate-pro',
    'postaffiliatepro': 'post-affiliate-pro',
    'reviews.io': 'reviews-co-uk-product-and-merchant-review-collection',
    'reviews-io': 'reviews-co-uk-product-and-merchant-review-collection',
    'reviewsio': 'reviews-co-uk-product-and-merchant-review-collection',
    'segment': 'segment-com-by-littledata',
    'sendinblue': 'sendinblue-tools',
    'snapchat-pixel': 'snapchat-ads',
    'snapchatpixel': 'snapchat-ads',
    'snapchat': 'snapchat-ads',
    'global-e': 'global-e',
    'globale': 'global-e',
    'google-optimize': 'google-optimize',
    'googleoptimize': 'google-optimize',
    'optimize': 'google-optimize',
    'heap': 'heap',
    'loyaltylion': 'loyaltylion',
    'loyalty-lion': 'loyaltylion',
    'meta-pixel': 'facebook',
    'metapixel': 'facebook',
    'meta': 'facebook',
    'tiktok-pixel': 'tiktok',
    'tiktokpixel': 'tiktok',
    'attentive': 'attentive',
    'attn': 'attentive',
    'attn-tag': 'attentive',
    'attntag': 'attentive',
    'ga4': 'google-analytics-4-ga4',
    'google-analytics-4': 'google-analytics-4-ga4',
    'google-analytics': 'google-analytics-4-ga4',
    'googleanalytics': 'google-analytics-4-ga4',
    'google-tag-manager': 'google-tag-manager-installer',
    'googletagmanager': 'google-tag-manager-installer',
    'gtm': 'google-tag-manager-installer',
    'klaviyo-sms': 'klaviyo-email-marketing',
    'klaviyosms': 'klaviyo-email-marketing',
    'stamped': 'product-reviews-addon',
    'stamped.io': 'product-reviews-addon',
    'stamped-io': 'product-reviews-addon',
    'stampedio': 'product-reviews-addon',
    'crisp': 'crisp',
    'crisp-chat': 'crisp',
    'crispchat': 'crisp',
    'mouseflow': 'mouseflow',
    'hubspot': 'hubspot-2',
    'hubspot-crm': 'hubspot-2',
    'smartlook': 'smartlook',
    'reconvert': 'reconvert-upsell-cross-sell'
  },
  canonicalAliases: {
    'pplr': 'Zepto Product Personalizer',
    'pplr-common': 'Zepto Product Personalizer',
    'pplrcommon': 'Zepto Product Personalizer',
    'zepto': 'Zepto Product Personalizer',
    'zeptoapps': 'Zepto Product Personalizer',
    'zepto-common': 'Zepto Product Personalizer',
    'zepto_common': 'Zepto Product Personalizer',
    'zeptocommon': 'Zepto Product Personalizer',
    'zepto-product-personalizer': 'Zepto Product Personalizer',
    'zeptoproductpersonalizer': 'Zepto Product Personalizer',
    'product-personalizer': 'Zepto Product Personalizer',
    'productpersonalizer': 'Zepto Product Personalizer',
    'cart-drawer-cart-upsell': 'Boostly',
    'cartdrawercartupsell': 'Boostly',
    'boostly': 'Boostly',
    'boostlycart': 'Boostly',
    'boostlycart-cart-drawer-upsell': 'Boostly',
    'boostlycartcartdrawerupsell': 'Boostly',
    'tinyseo': 'Tiny: SEO Image Optimizer',
    'infinseo': 'InfinSEO',
    'infinseo-seo-image-optimizer': 'InfinSEO',
    'infinseoseoimageoptimizer': 'InfinSEO',
    'avada': 'Avada',
    'popman': 'Popman',
    'popman-popups-social': 'Popman',
    'popmanpopupssocial': 'Popman',
    'blockify-fraud-filter': 'Blockify Fraud Filter',
    'seoant': 'SEO Ant',
    'sign-customizer': 'Neon Sign Customizer',
    'signcustomizer': 'Neon Sign Customizer',
    'neon-sign-customizer': 'Neon Sign Customizer',
    'neonsigncustomizer': 'Neon Sign Customizer',
    'attentive': 'Attentive',
    'attn': 'Attentive',
    'attn-tag': 'Attentive',
    'attntag': 'Attentive'
  }
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { WhichShopifyAppAliases: globalThis.WhichShopifyAppAliases };
}
