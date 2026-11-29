import base64
import importlib.util
import json
import os
import sys
import threading
import types
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path

seen = []
def align_file(path, transcript, language):
    with open(path, 'rb') as f:
        seen.append((path, f.read(), transcript, language))
    return [{'text': transcript, 'start': 0.1, 'end': 0.5}]

sys.modules['align_narration'] = types.SimpleNamespace(align_file=align_file)
spec = importlib.util.spec_from_file_location('align_server', Path(__file__).with_name('server.py'))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

class WorkerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), module.Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request(self, payload):
        connection = HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        connection.request('POST', '/align', json.dumps(payload), {'Content-Type': 'application/json'})
        response = connection.getresponse()
        result = response.status, json.loads(response.read())
        connection.close()
        return result

    def test_transports_audio_and_removes_temporary_file(self):
        status, result = self.request({'audio':base64.b64encode(b'audio').decode(),'transcript':'salut','language':'ro'})
        self.assertEqual(status, 200)
        self.assertEqual(result['words'][0]['text'], 'salut')
        path, audio, transcript, language = seen[-1]
        self.assertEqual((audio, transcript, language), (b'audio', 'salut', 'ro'))
        self.assertFalse(os.path.exists(path))

    def test_rejects_malformed_audio_and_language(self):
        self.assertEqual(self.request({'audio':'%%%','transcript':'test','language':'ro'})[0], 400)
        self.assertEqual(self.request({'audio':'YQ==','transcript':'test','language':'../../bad'})[0], 400)

if __name__ == '__main__':
    unittest.main()
