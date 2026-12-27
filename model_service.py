"""Optional private inference worker. Preinstall weights outside the web app."""
import os, io, json, base64, threading, hashlib, importlib.util
from collections import OrderedDict
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parent / "models"
os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("YOLO_OFFLINE", "true")
os.environ.setdefault("YOLO_CONFIG_DIR", str(ROOT / 'settings'))
os.environ.setdefault("OMP_NUM_THREADS", "2")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("YOLO_PATH", str(ROOT / 'yolo11n.pt'))
os.environ.setdefault("CLIP_PATH", str(ROOT / 'clip'))
if importlib.util.find_spec("xx_ent_wiki_sm"):
    os.environ.setdefault("SPACY_PATH", "xx_ent_wiki_sm")
lock = threading.Lock()
slots = threading.BoundedSemaphore(4)
failures = {}
visuals = OrderedDict()
paths = {'yolo': 'YOLO_PATH', 'clip': 'CLIP_PATH', 'nlp': 'SPACY_PATH'}
loaded = set()


def configured(name):
    path = os.getenv(paths[name])
    if not path:
        return False
    if name == 'nlp' and path == 'xx_ent_wiki_sm':
        return importlib.util.find_spec(path) is not None
    if name == 'clip':
        return any((Path(path) / f).is_file() for f in ('model.safetensors', 'pytorch_model.bin'))
    return Path(path).exists()


def unavailable(name, error):
    failures[name] = type(error).__name__
    print(name, 'unavailable', failures[name], flush=True)


@lru_cache(maxsize=3)
def load(name):
    path = os.getenv(paths[name])
    if not configured(name):
        return None
    if name == 'nlp':
        import spacy
        obj = spacy.load(path)
        if not any(obj.has_pipe(p) for p in ('parser', 'senter', 'sentencizer')):
            obj.add_pipe('sentencizer')
    elif name == 'yolo':
        from ultralytics import YOLO
        obj = YOLO(path)
    else:
        from transformers import CLIPModel, CLIPProcessor
        obj = (CLIPModel.from_pretrained(path, local_files_only=True).eval(),
               CLIPProcessor.from_pretrained(path, local_files_only=True, use_fast=False))
    failures.pop(name, None)
    loaded.add(name)
    return obj


@lru_cache(maxsize=1)
def advisory_matcher():
    from spacy.matcher import PhraseMatcher
    nlp = load('nlp')
    matcher = PhraseMatcher(nlp.vocab, attr='LOWER')
    phrases = {
        'traffic': ['traffic jam', 'road closed', 'traffic diversion', 'सड़क बंद', 'जाम'],
        'safety': ['theft', 'robbery', 'unsafe', 'scam', 'landslide', 'चोरी', 'खतरा'],
        'construction': ['construction', 'road repairs', 'roadworks', 'निर्माण'],
        'weather': ['storm', 'cyclone', 'heavy rain', 'flood', 'बाढ़', 'तूफान', 'भारी बारिश']
    }
    for kind, values in phrases.items():
        matcher.add(kind, [nlp.make_doc(v) for v in values])
    return matcher


def analyze(data):
    caption = str(data.get('caption', ''))[:5000]
    result = {}
    try:
        nlp = load('nlp') if caption else None
        if nlp and caption:
            doc = nlp(caption)
            ents = doc.ents
            result['advisories'] = {}
            for label, start, end in advisory_matcher()(doc):
                sentence = doc[start:end].sent
                result['advisories'].setdefault(doc.vocab.strings[label], sentence.text[:500])
            result['places'] = [e.text[:100] for e in ents
                                if e.label_ in ('GPE', 'LOC', 'FAC')][:6]
            result['venues'] = [e.text[:100] for e in ents
                                if e.label_ in ('ORG', 'FAC')][:6]
    except Exception as error:
        unavailable('nlp', error)
        result['nlp_unavailable'] = True
    if not data.get('photo'):
        return result
    from PIL import Image, ImageOps
    raw = base64.b64decode(data['photo'].split(',')[1], validate=True)
    key = hashlib.sha256(raw).digest()
    cached = visuals.get(key)
    if cached:
        visuals.move_to_end(key)
        result.update(cached)
    else:
        with Image.open(io.BytesIO(raw), formats=['JPEG', 'WEBP', 'PNG']) as opened:
            if opened.width * opened.height > 18000000:
                raise ValueError()
            opened.thumbnail((1600, 1600))
            image = ImageOps.exif_transpose(opened).convert('RGB')
        try:
            detector = load('yolo')
            if detector:
                pred = detector(image, imgsz=640, verbose=False, conf=0.40, device='cpu')[0]
                result['tags'] = sorted({pred.names[int(i)] for i in pred.boxes.cls})[:10]
        except Exception as error:
            unavailable('yolo', error)
            result['yolo_unavailable'] = True
    try:
        clip = load('clip')
        if clip:
            import torch
            model, processor = clip
            categories = ['temple', 'beach', 'food', 'vehicle', 'hotel room', 'mountain', 'street', 'other']
            labels = ['a travel photo of ' + s for s in categories[:-1]] + ['an unrelated image']
            text = ' '.join([caption, str(data.get('place', ''))]).strip()
            with torch.inference_mode():
                if not cached:
                    output = model(**processor(text=labels, images=image, return_tensors='pt', padding=True))
                    result['embedding'] = output.image_embeds[0].tolist()
                    result['category'] = categories[int(output.logits_per_image[0].argmax())]
                    if not result.get('yolo_unavailable'):
                        visuals[key] = {k: result[k] for k in ('embedding', 'category', 'tags') if k in result}
                        if len(visuals) > 128:
                            visuals.popitem(last=False)
                if text:
                    tokens = processor.tokenizer(text, return_tensors='pt', truncation=True, max_length=77)
                    feature = model.get_text_features(**tokens)[0]
                    result['match'] = float(torch.nn.functional.cosine_similarity(
                        feature, torch.tensor(result['embedding']), dim=0))
    except Exception as error:
        unavailable('clip', error)
        result['clip_unavailable'] = True
    return result


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, data):
        payload = json.dumps(data, allow_nan=False).encode()
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path != '/health':
            return self.reply(404, {})
        self.reply(200, {'service':'yatrika-models', 'loaded': sorted(loaded.copy()),
                         'failures': failures.copy(), 'configured': [n for n in paths if configured(n)]})

    def do_POST(self):
        if self.path == '/warm':
            if lock.acquire(False):
                def warm():
                    try:
                        for name in paths:
                            try:
                                load(name)
                            except Exception as error:
                                unavailable(name, error)
                    finally:
                        lock.release()
                threading.Thread(target=warm, daemon=True).start()
            return self.reply(202, {'status': 'warming'})
        length = int(self.headers.get('Content-Length', '0'))
        if self.path != '/analyze' or not 0 < length <= 23000000:
            return self.reply(400, {})
        if not slots.acquire(False):
            return self.reply(503, {})
        try:
            self.connection.settimeout(12)
            data = json.loads(self.rfile.read(length))
            with lock:
                result = analyze(data)
            self.reply(200, result)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self.reply(422, {})
        finally:
            slots.release()


if __name__ == '__main__':
    managed = os.getenv('MODEL_CHILD') == '1'
    address = ('127.0.0.1', 0) if managed else (os.getenv('MODEL_BIND', '127.0.0.1'), 8091)
    with ThreadingHTTPServer(address, Handler) as server:
        if managed:
            print('YATRIKA_PORT', server.server_port, flush=True)
            # Use a separate descriptor. Some Windows packages probe stdin
            # during import and hang if a blocking read owns its CRT lock.
            parent_fd = os.dup(sys.stdin.fileno())
            with open(os.devnull, "rb") as empty:
                os.dup2(empty.fileno(), sys.stdin.fileno())
            def watch_parent():
                os.read(parent_fd, 1)
                os.close(parent_fd)
                server.shutdown()
            threading.Thread(target=watch_parent, daemon=True).start()
        server.serve_forever()
