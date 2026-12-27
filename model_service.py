"""Optional private inference worker. Preinstall weights outside the web app."""
import os, io, json, base64, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from functools import lru_cache
from pathlib import Path

lock = threading.Lock()
paths = {'yolo': 'YOLO_PATH', 'clip': 'CLIP_PATH', 'nlp': 'SPACY_PATH'}
loaded = set()


@lru_cache(maxsize=3)
def load(name):
    path = os.getenv(paths[name])
    if not path or not Path(path).exists():
        return None
    if name == 'nlp':
        import spacy
        obj = spacy.load(path)
    elif name == 'yolo':
        from ultralytics import YOLO
        obj = YOLO(path)
    else:
        from transformers import CLIPModel, CLIPProcessor
        obj = (CLIPModel.from_pretrained(path, local_files_only=True).eval(),
               CLIPProcessor.from_pretrained(path, local_files_only=True))
    loaded.add(name)
    return obj


def analyze(data):
    caption = str(data.get('caption', ''))[:5000]
    result = {}
    try:
        nlp = load('nlp')
        if nlp and caption:
            result['places'] = [e.text[:100] for e in nlp(caption).ents
                                if e.label_ in ('GPE', 'LOC', 'FAC')][:6]
            result['venues'] = [e.text[:100] for e in nlp(caption).ents
                                if e.label_ in ('ORG', 'FAC')][:6]
    except Exception:
        result['nlp_unavailable'] = True
    if not data.get('photo'):
        return result
    from PIL import Image
    image = Image.open(io.BytesIO(base64.b64decode(data['photo'].split(',')[1], validate=True)))
    if image.width * image.height > 18000000:
        raise ValueError()
    image = image.convert('RGB')
    try:
        detector = load('yolo')
        if detector:
            pred = detector(image, imgsz=640, verbose=False, conf=0.45)[0]
            result['tags'] = sorted({pred.names[int(i)] for i in pred.boxes.cls})[:10]
    except Exception:
        result['yolo_unavailable'] = True
    try:
        clip = load('clip')
        if clip:
            import torch
            model, processor = clip
            categories = ['temple', 'beach', 'food', 'vehicle', 'hotel room', 'mountain', 'street', 'other']
            labels = ['a photo of a ' + s for s in categories]
            text = ' '.join([caption, str(data.get('place', ''))]).strip()
            with torch.inference_mode():
                output = model(**processor(text=labels + ([text] if text else []), images=image,
                                           return_tensors='pt', padding=True, truncation=True, max_length=77))
                visual = output.image_embeds[0]
                sims = output.text_embeds @ visual
                result['embedding'] = visual.tolist()
                result['category'] = categories[int(sims[:len(labels)].argmax())]
                if text:
                    result['match'] = float(sims[-1])
    except Exception:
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
        self.reply(200, {'loaded': sorted(loaded.copy()), 'configured': [
            name for name, key in paths.items() if os.getenv(key) and Path(os.getenv(key)).exists()]})

    def do_POST(self):
        length = int(self.headers.get('Content-Length', '0'))
        if self.path != '/analyze' or not 0 < length <= 23000000:
            return self.reply(400, {})
        if not lock.acquire(False):
            return self.reply(503, {})
        try:
            self.reply(200, analyze(json.loads(self.rfile.read(length))))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:
            self.reply(422, {})
        finally:
            lock.release()


if __name__ == '__main__':
    ThreadingHTTPServer((os.getenv('MODEL_BIND', '127.0.0.1'), 8091), Handler).serve_forever()
