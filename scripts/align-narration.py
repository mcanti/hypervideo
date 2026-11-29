#!/usr/bin/env python3
"""Align supplied narration text to an audio file using WhisperX."""
import json
import sys
from contextlib import redirect_stdout

# The worker serializes access and caches the most recently used model.
_cached_language = None
_cached_model = None
_cached_metadata = None


def align_file(audio_path, transcript, language):
    global _cached_language, _cached_model, _cached_metadata
    with redirect_stdout(sys.stderr):
        import torch
        import whisperx
        device = 'cuda' if torch.cuda.is_available() else 'cpu'
        audio = whisperx.load_audio(audio_path)
        if _cached_language != language:
            _cached_model = None
            _cached_metadata = None
            _cached_language = None
            _cached_model, _cached_metadata = whisperx.load_align_model(language_code=language, device=device)
            _cached_language = language
        duration = len(audio) / 16000
        segments = [{'start': 0.0, 'end': duration, 'text': transcript}]
        # Linear interpolation avoids requiring SciPy merely for sentence boundaries.
        result = whisperx.align(segments, _cached_model, _cached_metadata, audio, device, interpolate_method='linear', return_char_alignments=False)
    words = []
    for segment in result.get('segments', []):
        for word in segment.get('words', []):
            if 'start' in word and 'end' in word and word['end'] > word['start']:
                words.append({'text': word['word'], 'start': word['start'], 'end': word['end'], 'confidence': word.get('score')})
    return words


def main():
    request = json.load(sys.stdin)
    print(json.dumps({'words': align_file(request['audioPath'], request['transcript'], request['language'])}, ensure_ascii=False))


if __name__ == '__main__':
    main()
