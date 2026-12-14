#!/usr/bin/env python3
"""Free voiceover for SwapDraws with Microsoft Edge voices (pip install edge-tts).
   python3 tools/tts_edge.py script.txt [--voice en-IN-NeerjaNeural] [--out vo]
Writes <out>.mp3 and <out>.words.json ([{word,start,end}] in seconds). Add both in the app: Voice → Upload audio."""
import argparse, asyncio, json
import edge_tts

async def main(a):
    text = ' '.join(open(a.script, encoding='utf-8').read().split())
    c = edge_tts.Communicate(text, a.voice, boundary='WordBoundary')
    words = []
    with open(a.out + '.mp3', 'wb') as f:
        async for ch in c.stream():
            if ch['type'] == 'audio': f.write(ch['data'])
            elif ch['type'] == 'WordBoundary':
                words.append({'word': ch['text'], 'start': round(ch['offset'] / 1e7, 3), 'end': round((ch['offset'] + ch['duration']) / 1e7, 3)})
    json.dump(words, open(a.out + '.words.json', 'w', encoding='utf-8'), ensure_ascii=False)
    print(f'{a.out}.mp3 + {a.out}.words.json ({len(words)} words)')

if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('script'); ap.add_argument('--voice', default='en-IN-NeerjaNeural'); ap.add_argument('--out', default='vo')
    asyncio.run(main(ap.parse_args()))
