import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

os.environ.setdefault('SUPABASE_URL', 'https://example.test')
os.environ.setdefault('SUPABASE_SECRET_KEY', 'fixture-only-key')

def module(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + '.py'))
    result = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(result)
    return result

sync = module('telephony_event_sync')
uploader = module('recording_uploader')

class IngestionTests(unittest.TestCase):
    def test_duplicate_cdr_prefers_complete_answered_snapshot(self):
        answered = dict(record_key='call', disposition='ANSWERED', billable_seconds=10, duration_seconds=24, destination_channel='carrier')
        hangup = dict(record_key='call', disposition='ANSWERED', billable_seconds=0, duration_seconds=0, destination_channel=None)
        self.assertEqual(sync.deduplicate([answered, hangup], 'record_key'), [answered])
        self.assertEqual(sync.deduplicate([hangup, answered], 'record_key'), [answered])

    def test_unchanged_rows_are_not_resent(self):
        sync.LAST_SENT.clear()
        row = dict(record_key='call', disposition='ANSWERED')
        self.assertEqual(sync.unchanged_filtered([row], 'record_key'), [row])
        sync.remember_sent([row], 'record_key')
        self.assertEqual(sync.unchanged_filtered([row], 'record_key'), [])
        changed = dict(row, disposition='NO ANSWER')
        self.assertEqual(sync.unchanged_filtered([changed], 'record_key'), [changed])

    def test_duplicate_cel_key_is_sent_once(self):
        self.assertEqual(len(sync.deduplicate([dict(event_key='event'), dict(event_key='event')], 'event_key')), 1)

    def test_uploader_processes_newest_first_and_caches_uploaded_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for name in ['a.wav', 'b.wav']: (root / name).write_bytes(b'fixture')
            uploader.UPLOADED_CACHE.clear()
            with patch.object(uploader, 'RECORDING_ROOT', root), patch.object(uploader, 'load_cdr_index', return_value={}), patch.object(uploader, 'already_uploaded', return_value=True) as check:
                uploader.process_once()
                self.assertEqual([call.args[0] for call in check.call_args_list], ['b.wav', 'a.wav'])
                uploader.process_once()
                self.assertEqual(check.call_count, 2)

if __name__ == '__main__': unittest.main()
