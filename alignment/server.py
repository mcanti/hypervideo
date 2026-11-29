"""Private WhisperX HTTP worker; no application filesystem paths cross the boundary."""
import base64
import binascii
import json
import os
import re
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from align_narration import align_file

MAX_BODY = 140 * 1024 * 1024
lock = threading.Lock()  # Models are memory hungry; serialize access and model changes.

class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == '/health':
            self.reply(200, {'ok': True})
        else:
            self.reply(404, {'error': 'Not found'})

    def do_POST(self):
        if self.path != '/align':
            self.reply(404, {'error': 'Not found'})
            return
        filename = None
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if size <= 0 or size > MAX_BODY:
                self.reply(413, {'error': 'Request too large or empty'})
                return
            body = json.loads(self.rfile.read(size))
            transcript, language = body.get('transcript'), body.get('language')
            if not isinstance(transcript, str) or not transcript.strip() or len(transcript) > 30000 or not isinstance(language, str) or not re.fullmatch('[a-z]{2,3}', language):
                self.reply(400, {'error': 'Invalid transcript or language'})
                return
            audio = base64.b64decode(body.get('audio', ''), validate=True)
            if not audio or len(audio) > 100 * 1024 * 1024:
                self.reply(400, {'error': 'Invalid audio'})
                return
            with tempfile.NamedTemporaryFile(prefix='alignment-', delete=False) as f:
                filename = f.name
                f.write(audio)
            del audio, body
            with lock:
                words = align_file(filename, transcript, language)
            if not words:
                self.reply(422, {'error': 'No words could be aligned'})
                return
            self.reply(200, {'words': words})
        except (ValueError, TypeError, binascii.Error, json.JSONDecodeError):
            self.reply(400, {'error': 'Invalid request'})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as err:
            print(f'Alignment failed: {err}', flush=True)
            self.reply(503, {'error': 'Alignment failed; check worker logs and model availability'})
        finally:
            if filename:
                try:
                    os.unlink(filename)
                except FileNotFoundError:
                    pass

    def log_message(self, format, *args):
        print('%s - %s' % (self.address_string(), format % args), flush=True)

if __name__ == '__main__':
    ThreadingHTTPServer(('0.0.0.0', int(os.environ.get('PORT', '8080'))), Handler).serve_forever()
