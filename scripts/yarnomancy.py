#!/usr/bin/env python3
"""Authorized Yarnomancy API bridge. All data moves over stdio or authenticated HTTP."""
import hashlib
import json
import os
import sys
import urllib.request
from urllib.parse import quote, urlsplit


def request(route, params=None):
    base = os.environ['YARN_API'].rstrip('/')
    if not base.startswith(('https://', 'http://127.0.0.1:', 'http://localhost:')):
        raise ValueError('HTTPS or local endpoint required')
    headers = {'Content-Type': 'application/json'}
    if os.getenv('YARN_TOKEN'):
        headers['Authorization'] = 'Bearer ' + os.environ['YARN_TOKEN']
    url = base + '/' + route if params is not None else base.removesuffix('/api') + '/assets/' + quote(route, safe='')
    data = json.dumps(params).encode() if params is not None else None
    if data and len(data)>768*1024:
        raise ValueError("Yarnomancy JSON request exceeds 768 KiB")
    with urllib.request.urlopen(urllib.request.Request(url, data, headers), timeout=60) as response:
        if params is None:
            import base64
            if response.headers.get_content_type() == "application/json":
                signed = json.load(response)['url']
                remote = urlsplit(signed)
                if remote.scheme != 'https' or not (remote.hostname or '').endswith('.amazonaws.com'):
                    raise ValueError('Expected signed S3 asset URL')
                # Presigned requests must not carry the upstream bearer token.
                with urllib.request.urlopen(signed, timeout=60) as art:
                    return dict(mime=art.headers.get_content_type(), data=base64.b64encode(art.read()).decode())
            return dict(mime=response.headers.get_content_type(),
                        data=base64.b64encode(response.read()).decode())
        result = json.load(response)
        if "manifest_url" in result:
            signed=result["manifest_url"]
            remote=urlsplit(signed)
            if remote.scheme!="https" or not (remote.hostname or "").endswith(".amazonaws.com"):
                raise ValueError("Expected signed S3 manifest")
            with urllib.request.urlopen(signed,timeout=60) as stream:
                raw=stream.read()
            if hashlib.sha256(raw).hexdigest()!=result.get("sha256"):
                raise ValueError("Manifest hash mismatch")
            result=json.loads(raw)
        if 'error' in result:
            raise ValueError(result['error'])
        return result


def package(response):
    e, book = response['edition'], response['book']
    pages = {p['id']: p for p in book['pages'] + book.get('library', [])}
    places = {o['id']: o for o in book['order']}
    docs = {}
    for oid, place in places.items():
        page = pages.get(place['page'])
        if not page or page.get('removed') or page['kind'] in ('Arc', 'Thread', 'Event', 'Experience'):
            continue
        parent = places.get(place.get('parent'), {})
        parent_title = pages.get(parent.get('page'), {}).get('title', '')
        parts, notes, slots, art = [], [], [], []
        if page.get('cover'):
            art.append(page['cover'])
            slots.append(dict(id='lead', asset=art[0], role='opener'))
        for part in page['parts']:
            kind = part['kind']
            if kind == 'annotation':
                notes.append(dict(id=part['id'], text=part['body'], anchor=part.get('anchor') or part.get('passage') or part['id'],
                                  part_id=part.get('passage'), display=part.get('display'), category=part.get('category')))
            elif kind in ('image', 'panel') and part.get('art'):
                asset = part['art']
                art.append(asset)
                role = part.get('treatment') or ('inline' if parts else 'opener')
                slot = dict(id=part['id'], asset=asset, role=role, caption=part.get('caption', ''),
                            part_id=parts[-1]['id'] if parts else '')
                if role == 'opener' and not any(x['role'] == 'opener' for x in slots):
                    slots.insert(0, slot)
                else:
                    slots.append(slot)
            elif kind in ('paragraph', 'heading', 'line', 'action', 'briefing', 'objective', 'aftermath', 'outcome', 'transition') and part.get('body'):
                parts.append(dict(id=part['id'], body=part['body'], page_id=page['id'], kind=kind, source_part=part))
        if not parts and not slots:
            continue
        docs[oid] = dict(id=oid, placement_id=oid, page_id=page['id'], group=parent_title,
                         title=page['title'] or parent_title or page['kind'], kind=page['kind'],
                         structure=page.get('fields', {}).get('structure', 'work'),
                         form=page.get('fields', {}).get('form', 'prose'),
                         parts=parts, notes=notes, slots=slots, art=list(dict.fromkeys(art)))
    stamp = hashlib.sha256(json.dumps([e['id'], e['head'], docs, list(docs)], sort_keys=True).encode()).hexdigest()
    return dict(edition=e['id'], head=e['head'], title=e['title'], sha=stamp,
                frozen=e['frozen'], docs=docs, orders=[list(docs)], volumes=[e['title']])


def sync(args):
    if args['action'] == 'asset':
        return request(args['asset'])

    def pull():
        op = os.getenv('YARN_EXPORT_OP', 'read_edition')
        result = request(op, {'edition': args['edition']})
        return package(result) if op == 'read_edition' else result

    b = pull()
    if args['action'] == 'push':
        if b['sha'] != args['source']:
            proposal=args['proposal']
            current=b["docs"].get(proposal["id"],{}).get("parts",[])
            if any(x["id"]==proposal["part"]["id"] and x.get("page_id")==proposal["part"].get("page_id") and x["body"]==proposal["body"] for x in current):
                return b
            raise ValueError("Source changed. Pull and compare before retrying")
        if b["frozen"]:
            raise ValueError('Refresh or select a working edition first')
        proposal = args['proposal']
        doc = b['docs'][proposal['id']]
        part = next(x for x in doc['parts'] if x['id'] == proposal['part']['id'])
        if part != proposal['part']:
            raise ValueError('Passage or binding changed')
        full = part['source_part'].copy()
        if full['id'] != part['id'] or full['body'] != part['body']:
            raise ValueError('Invalid source binding')
        full['body'] = proposal['body']
        request('revise_passage', dict(edition=args['edition'], expected=b['head'],
                page_id=part['page_id'], part=full, summary='Presswright copy fit by '+(args.get('actor') or 'editor')))
        b = pull()
        if not any(x['id'] == part['id'] and x['body'] == proposal['body'] for x in b['docs'][proposal['id']]['parts']):
            raise ValueError('Refresh and check receipt before retrying')
    return b


if __name__ == '__main__':
    json.dump(sync(json.load(sys.stdin)), sys.stdout)
