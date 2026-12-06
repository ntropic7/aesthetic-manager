"""Shared helpers for the Playwright tests that inline the app's ES modules into one page script."""
import re
from pathlib import Path

ROOT = Path(__file__).parents[1]


def _strip_exports(text):
    return text.replace('export const ', 'const ').replace('export function ', 'function ').replace('export class ', 'class ')


def inline_app_code():
    """domain.js, rowsync.js + sync.js and app.js as one classic script, with the module imports removed."""
    domain = _strip_exports((ROOT / 'web/domain.js').read_text())
    rowsync = _strip_exports((ROOT / 'web/rowsync.js').read_text())
    sync = re.sub(r"^import \{[^}]*\} from '\./rowsync\.js';\n", '', _strip_exports((ROOT / 'web/sync.js').read_text()), flags=re.M)
    app = re.sub(r"^import \{[^}]*\} from '\./(domain|sync)\.js';\n?", '', (ROOT / 'web/app.js').read_text(), flags=re.M)
    assert 'import ' not in sync.split('\n', 3)[0] and not app.startswith('import '), 'module imports left in inlined code'
    return '\n'.join([
        '(function(){', domain, 'Object.assign(window,{bookingConflict,validateSlot,validateShopState});})();',
        '(function(){', rowsync, sync, 'Object.assign(window,{RemoteState,serverMode,configurationReady,__rowsync:{buildState}});})();',
        app,
    ])
