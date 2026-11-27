"""Configure the private Google connection without printing or distributing keys."""
import getpass
import json
import os
import re
import tempfile
from pathlib import Path


def main():
    root = Path(__file__).resolve().parent
    data_dir = Path(os.environ.get('MBL_DATA_DIR', root / 'data')).resolve()
    if data_dir == root / 'public' or root / 'public' in data_dir.parents:
        raise SystemExit('Unsafe data directory. Choose a private directory outside public/.')

    print('Connect the database owned by your chosen Google account.')
    print('Find MBL_API_KEY in Apps Script: Project Settings > Script properties.')
    url = input('Web app URL (ending /exec): ').strip()
    if not re.fullmatch(r'https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec', url):
        raise SystemExit('Invalid deployment URL. Use the Web app /exec URL, not /dev.')
    key = getpass.getpass('Private API key (input hidden): ').strip()
    if not re.fullmatch(r'[0-9a-fA-F]{64}', key):
        raise SystemExit('Invalid key. Copy the entire 64-character MBL_API_KEY value.')

    # Verify the proposed settings first. A typo must not replace a working setup.
    import server
    previous = {name: os.environ.get(name) for name in ('MBL_SHEETS_URL', 'MBL_SHEETS_SECRET')}
    os.environ['MBL_SHEETS_URL'] = url
    os.environ['MBL_SHEETS_SECRET'] = key
    try:
        _, connection = server.google_call('ping')
    except server.APIError as error:
        raise SystemExit('Connection not verified. Existing configuration was kept. ' + error.message)
    finally:
        for name, value in previous.items():
            if value is None:
                os.environ.pop(name, None)
            else:
                os.environ[name] = value

    data_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    descriptor, temp_name = tempfile.mkstemp(prefix='google-config-', suffix='.tmp', dir=data_dir)
    try:
        with os.fdopen(descriptor, 'w', encoding='utf-8') as output:
            json.dump({'url': url, 'key': key}, output, indent=2)
            output.flush()
            os.fsync(output.fileno())
        os.replace(temp_name, data_dir / 'google-config.json')
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)
    print('Connected to Google Sheets. Private configuration saved.')
    print('Registration database: ' + connection['sheetUrl'])
    print('Start the website with START-MBL.bat. Keep the data directory private.')
    if any(value for value in previous.values()):
        print('Environment variables are set and take priority over this local file; keep those settings consistent.')


if __name__ == '__main__':
    main()
