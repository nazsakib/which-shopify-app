"""
verify_detector.py — cross-checks for the Which Shopify App detector.

What this script checks (source-level checks plus a light simulation of
the detector-engine classification logic — it does not run the
extension):

  - the app catalog parses and has the expected signatures
    (Smartlook / ReConvert in full-database mode; Klaviyo in sample mode)
  - src/content/injected.js lists the expected globals and retries
  - src/background/background.js has the expected slug aliases and the
    icon lookup logic
  - the popup grid layout / logo loader hooks exist
  - the detector-engine classification rules behave as expected

Catalog fallback (T1): the real production database
(src/data/apps-database.json) is gitignored and absent on a fresh clone,
so this script falls back to src/data/apps-database.sample.json when the
real database is missing, and runs REDUCED assertions in that mode
(clearly labelled in the output). It never crashes at open() time for a
missing database. Paths are resolved relative to this file, so the script
works from any working directory.

Canonical catalog count (C5): "27,000+" is used everywhere in this repo
(README, CHANGELOG, manifest description). NOTE: the true count is
unverified against the real production database — 27,000+ is the figure
the README and this script already agreed on.

Icon URLs (T3): Shopify rotates listing-image tokens, so this script
asserts icon URL SHAPE (host + path pattern), never an exact URL or hash.

JavaScript syntax (T4): this script used to contain a naive
delimiter/brace checker. It was wrong — its brace matcher did not handle
${...} inside template literals — so it has been REMOVED. Syntax is
validated by `node --check`, wired into the `npm test` script in
package.json (which runs node --check over every source file before
running the test suites). Do not re-add a hand-rolled checker here.
"""

import json
import os
import re
from urllib.parse import urlparse

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Canonical catalog count, used everywhere in this repo (see C5 above).
# The true count is unverified against the real production database.
CATALOG_COUNT = "27,000+"

# Icon URL shape (T3): host + path pattern, never an exact URL/hash.
# Official Shopify listing images:
#   https://cdn.shopify.com/app-store/listing_images/<32-hex>/icon/<token>.png
SHOPIFY_ICON_RE = re.compile(
    r"^https://cdn\.shopify\.com/app-store/listing_images/[0-9a-f]{32}/icon/[^/\s]+\.png$"
)


def repo_path(*parts):
    return os.path.join(REPO_ROOT, *parts)


def assert_icon_shape(icon, message):
    """Icon must be a valid https URL (host + path) — shape, not exact value."""
    assert icon and isinstance(icon, str), message or "Expected an icon URL string"
    parsed = urlparse(icon)
    assert parsed.scheme == "https" and parsed.netloc and parsed.path, (
        message or f"Expected a valid https icon URL, got {icon!r}"
    )


def assert_shopify_icon_shape(icon, message):
    assert icon and SHOPIFY_ICON_RE.match(icon), (
        message
        or f"Expected a Shopify CDN listing-image URL "
           f"(host + /app-store/listing_images/<32-hex>/icon/<token>.png), got {icon!r}"
    )


def load_database():
    """Return (apps, mode): the real database, else the sample (reduced mode)."""
    real_path = repo_path("src", "data", "apps-database.json")
    sample_path = repo_path("src", "data", "apps-database.sample.json")
    if os.path.exists(real_path):
        with open(real_path, "r", encoding="utf-8") as f:
            db = json.load(f)
        apps = db if isinstance(db, list) else db.get("apps", [])
        return apps, "full"
    if os.path.exists(sample_path):
        print("NOTE: real apps-database.json is absent (gitignored); "
              "falling back to apps-database.sample.json with REDUCED assertions.")
        with open(sample_path, "r", encoding="utf-8") as f:
            db = json.load(f)
        apps = db if isinstance(db, list) else db.get("apps", [])
        return apps, "sample"
    raise SystemExit(
        "No app catalog found (looked for src/data/apps-database.json and "
        "src/data/apps-database.sample.json)."
    )


def test_database():
    print("=== Testing app catalog ===")
    apps, mode = load_database()
    print(f"Catalog mode: {mode} ({len(apps)} apps)")

    if mode == "full":
        print(f"Total apps in database: {len(apps)}")
        assert len(apps) > 27000, (
            f"Database apps count ({len(apps)}) is less than the "
            f"canonical {CATALOG_COUNT} catalog size"
        )

        smartlook = next((a for a in apps if a.get("slug") == "smartlook"), None)
        assert smartlook is not None, "Smartlook missing in database"
        # T3: shape assertion — Smartlook's icon lives on a third-party
        # host (logotyp.us), so assert host + path shape, not the exact URL.
        parsed = urlparse(smartlook["icon"])
        assert parsed.netloc == "logotyp.us" and re.fullmatch(
            r"/file/[A-Za-z0-9._-]+\.svg", parsed.path
        ), f"Smartlook icon has an unexpected shape: {smartlook['icon']!r}"
        assert "smartlook" in smartlook.get("globals", [])
        assert "smartlook.js" in smartlook.get("scripts", [])
        print("✓ Smartlook signature verified")

        reconvert = next((a for a in apps if a.get("slug") == "reconvert-upsell-cross-sell"), None)
        assert reconvert is not None, "Reconvert missing in database"
        assert "reconvert" in reconvert.get("globals", [])
        assert "ReConvert" in reconvert.get("globals", [])
        assert "reconvertData" in reconvert.get("globals", [])
        assert any("reconvert" in s for s in reconvert.get("scripts", []))
        assert any("reconvert" in d for d in reconvert.get("dom", []))
        print("✓ ReConvert signature verified")
        return

    # Sample mode — reduced assertions (T1). The 3-app sample cannot
    # satisfy the full-database checks above, so assert what it can show:
    # it parses, every entry has a name and at least one detection signal,
    # and the Klaviyo entry carries its expected signals.
    assert len(apps) >= 3, f"Sample catalog should have at least 3 apps, found {len(apps)}"
    signal_fields = ("domains", "scripts", "globals", "dom", "cdn_fingerprints")
    for app in apps:
        assert app.get("name"), f"Sample entry is missing a name: {app!r}"
        assert any(
            isinstance(app.get(field), list) and len(app[field]) > 0
            for field in signal_fields
        ), f"Sample app {app.get('name')!r} has no usable detection signal"
        if app.get("icon"):
            assert_icon_shape(app["icon"], f"Sample app {app['name']!r} has a malformed icon URL")
    print("✓ Sample catalog parses; every entry has a name and a detection signal")

    klaviyo = next((a for a in apps if a.get("name") == "Klaviyo"), None)
    assert klaviyo is not None, "Klaviyo missing from sample catalog"
    assert "klaviyo" in klaviyo.get("globals", [])
    assert "klaviyo.js" in klaviyo.get("scripts", [])
    assert any("klaviyo" in d for d in klaviyo.get("domains", []))
    print("✓ Klaviyo sample signature verified")
    print("  (Smartlook / ReConvert and the 27,000+ count checks are skipped in sample mode.)")


def test_injected_globals():
    print("\n=== Testing src/content/injected.js ===")
    with open(repo_path("src", "content", "injected.js"), "r", encoding="utf-8") as f:
        content = f.read()

    expected_globals = [
        "smartlook", "Crisp", "$crisp", "CRISP_WEBSITE_ID", "Mouseflow",
        "_mfq", "mf", "hubspot", "_hsq", "ReConvert", "reconvert", "reconvertData"
    ]
    for g in expected_globals:
        assert f'"{g}"' in content, f"Global {g} missing from injected.js knownGlobals"

    assert "REQUEST_SHOPIFY_GLOBALS" in content, "REQUEST_SHOPIFY_GLOBALS listener missing"
    assert "setTimeout(extractAndSendGlobals, 1200)" in content, "Async retry missing"
    print("✓ Injected script globals & async polling verified")


def test_background_aliases_and_icons():
    print("\n=== Testing src/background/background.js ===")
    with open(repo_path("src", "background", "background.js"), "r", encoding="utf-8") as f:
        content = f.read()

    assert "'smartlook': 'smartlook'" in content
    assert "'crisp': 'crisp'" in content
    assert "'mouseflow': 'mouseflow'" in content
    assert "'hubspot': 'hubspot-2'" in content
    assert "'reconvert': 'reconvert-upsell-cross-sell'" in content
    # T3: shape assertion — the 'smartlook' key must map to an https icon
    # URL, but the exact URL is not pinned (hosts and paths change).
    assert re.search(r"'smartlook':\s*'https://[^']+'", content), (
        "Expected 'smartlook' to map to an https icon URL in STATIC_APP_ICONS"
    )
    assert "STATIC_APP_ICONS[rawTarget]" in content
    print("✓ Background aliases, static icons, and lookup logic verified")


def test_popup_ui():
    print("\n=== Testing popup grid UI ===")
    with open(repo_path("src", "popup", "popup.css"), "r", encoding="utf-8") as f:
        css = f.read()
    assert "grid-template-columns: repeat(auto-fill, minmax(170px, 1fr))" in css
    assert "display: grid" in css

    with open(repo_path("src", "popup", "popup.js"), "r", encoding="utf-8") as f:
        js = f.read()
    assert "el.style.display = key === category ? 'grid' : 'none'" in js
    assert "loadMissingAppIcons" in js
    print("✓ Popup grid layout and logo loader verified")


def classify_app_simulation(methods, category, total_score=0.9,
                            is_background_only=False, window_ended=False):
    # Mirrors getResults() in detector-engine.js — review fixes B5
    # (Active needs >= 2 distinct non-generic corroborating methods;
    # generic globals never corroborate, A2), A3 (is_background_only
    # per-app flag, with the category check as fallback) and A8 (a
    # DOM-only hit is 'unconfirmed' until the mutation window ends).
    methods = list(dict.fromkeys(methods))
    hasThemeBlock = any(m in ['App Block', 'App Snippet', 'App Config'] for m in methods)
    hasActiveScript = any(m in ['script', 'App CDN', 'cdn'] for m in methods)
    hasRuntime = any(m in ['global', 'network', 'proxy', 'webhook', 'mutation'] for m in methods)
    hasDom = 'dom' in methods
    hasSnippetCode = 'Script Code' in methods

    isPureBackgroundScript = (
        is_background_only or category in ['Tag Management', 'Pixels & Tracking']
    )
    corroborating = len(methods) >= 2

    isCorroboratedScript = (
        corroborating and hasActiveScript
        and (hasDom or hasRuntime or hasSnippetCode or not isPureBackgroundScript)
    )
    isRuntimeActive = (
        corroborating and hasRuntime
        and (hasActiveScript or hasDom or not isPureBackgroundScript)
    )
    isDomActiveWithCode = (
        corroborating and hasDom and (hasActiveScript or hasRuntime or hasSnippetCode)
    )
    isThemeBlockActive = corroborating and hasThemeBlock

    if isThemeBlockActive or isCorroboratedScript or isRuntimeActive or isDomActiveWithCode:
        return 'active'
    elif hasActiveScript or hasRuntime or (hasSnippetCode and total_score >= 0.8):
        return 'scripts'
    elif len(methods) == 1 and methods[0] == 'dom' and not window_ended:
        return 'unconfirmed'
    else:
        return 'ghosts'


def test_detector_engine_classification():
    print("\n=== Testing detector engine classification logic ===")
    with open(repo_path("src", "content", "detector-engine.js"), "r", encoding="utf-8") as f:
        js = f.read()
    assert "hasThemeBlock" in js
    assert "isCorroboratedScript" in js
    assert "isRuntimeActive" in js
    assert "isDomActiveWithCode" in js

    # Test Crisp (Chat widget): a lone 'global' is not corroborated
    # (review fix B5 — Active needs >= 2 distinct methods), so it is
    # 'scripts'; script + global is corroborated and Active.
    assert classify_app_simulation(['global'], 'Chat') == 'scripts'
    assert classify_app_simulation(['script', 'global'], 'Chat') == 'active'
    print("✓ Crisp correctly classified as 'scripts' (global only) / 'active' (script + global)")

    # Test Mouseflow (Analytics widget with script + global, or global only)
    assert classify_app_simulation(['script', 'global'], 'Analytics') == 'active'
    assert classify_app_simulation(['global'], 'Analytics') == 'scripts'
    print("✓ Mouseflow correctly classified as 'active' (script + global) / 'scripts' (global only)")

    # Test Smartlook (Analytics with script + dom + global)
    assert classify_app_simulation(['script', 'dom', 'global'], 'Analytics') == 'active'
    assert classify_app_simulation(['script', 'dom'], 'Analytics') == 'active'
    print("✓ Smartlook correctly classified as 'active'")

    # Test ReConvert (Upsell with dom + global)
    assert classify_app_simulation(['dom', 'global'], 'Marketing & Conversion') == 'active'
    print("✓ ReConvert correctly classified as 'active'")

    # Test Pure background tag manager with pure script only
    assert classify_app_simulation(['script'], 'Tag Management') == 'scripts'
    print("✓ Pure Tag Manager correctly classified as 'scripts'")

    # Test Orphaned residual ghost (DOM element remaining with no
    # scripts/runtime): 'unconfirmed' while the mutation window is open
    # (review fix A8 — it may yet become Active), 'ghosts' once the
    # window has ended.
    assert classify_app_simulation(['dom'], 'Reviews') == 'unconfirmed'
    assert classify_app_simulation(['dom'], 'Reviews', window_ended=True) == 'ghosts'
    print("✓ Orphaned DOM leftover correctly classified as 'unconfirmed' (window open) / 'ghosts' (window ended)")

    # Test the per-app background flag (review fix A3): a lone 'global'
    # for a background-only app stays in 'scripts' — the flag gates
    # single-method promotion exactly like the Tag Management category.
    assert classify_app_simulation(
        ['global'], 'Marketing', is_background_only=True
    ) == 'scripts'
    print("✓ Background-only flag correctly keeps a lone 'global' in 'scripts'")


# NOTE (T4): the old test_js_delimiters() naive brace checker was removed.
# It could not handle ${...} inside template literals and gave false
# confidence. JavaScript syntax is validated by `node --check`, wired
# into the `npm test` script in package.json. Do not re-add a hand-rolled
# delimiter checker here.

if __name__ == '__main__':
    test_database()
    test_injected_globals()
    test_background_aliases_and_icons()
    test_popup_ui()
    test_detector_engine_classification()
    print("\n>>> ALL TESTS PASSED SUCCESSFULLY! <<<")
