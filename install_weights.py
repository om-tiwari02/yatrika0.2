"""Download the exact local image models used by the Yatrika worker."""
from pathlib import Path
from urllib.request import urlopen
from hashlib import sha256
from shutil import copyfileobj
from time import sleep
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parent / 'models'
CLIP = 'https://huggingface.co/openai/clip-vit-base-patch32/resolve/3d74acf9a28c67741b2f4f2ea7635f0aaf6f0268/'
WEIGHTS = 'a63082132ba4f97a80bea76823f544493bffa8082296d62d71581a4feff1576f'


def fetch(task):
    name, url, expected = task
    path = ROOT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    def valid(file):
        if not file.is_file():
            return False
        if not expected:
            return file.stat().st_size > 0
        digest = sha256()
        with file.open('rb') as stream:
            for part in iter(lambda: stream.read(1024*1024), b''):
                digest.update(part)
        return digest.hexdigest() == expected

    if valid(path):
        return
    tmp = path.with_suffix(path.suffix + '.part')
    for attempt in range(3):
        try:
            with urlopen(url, timeout=90) as response, tmp.open('wb') as target:
                copyfileobj(response, target, 1024*1024)
            if not valid(tmp):
                raise ValueError('Unexpected file contents')
            tmp.replace(path)
            print(name, path.stat().st_size, flush=True)
            return
        except Exception as error:
            if attempt == 2:
                raise RuntimeError(f'{name} could not be installed ({type(error).__name__})') from None
            sleep(2**attempt)


if __name__ == '__main__':
    tasks = [('yolo11n.pt', 'https://github.com/ultralytics/assets/releases/download/v8.3.0/yolo11n.pt', '0ebbc80d4a7680d14987a577cd21342b65ecfd94632bd9a8da63ae6417644ee1')]
    for file in ['pytorch_model.bin', 'config.json', 'merges.txt', 'preprocessor_config.json',
                 'special_tokens_map.json', 'tokenizer.json', 'tokenizer_config.json', 'vocab.json']:
        tasks.append(('clip/' + file, CLIP + file, WEIGHTS if file == 'pytorch_model.bin' else None))
    with ThreadPoolExecutor(3) as pool:
        list(pool.map(fetch, tasks))
    (ROOT / 'enabled').touch()
