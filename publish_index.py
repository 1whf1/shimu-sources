#!/usr/bin/env python3
import argparse
import hashlib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE_REPO = '1whf1/shimu-sources'
ID = re.compile(r'[a-z0-9][a-z0-9_-]{0,31}')
VERSION = re.compile(r'[0-9]+\.[0-9]+\.[0-9]+')
CATEGORIES = ('anime', 'drama', 'comic', 'novel', 'movie')


def git(*args):
    return subprocess.check_output(['git', '-C', str(ROOT), *args])


def build_index(tag):
    if not tag.startswith('v') or not VERSION.fullmatch(tag[1:]):
        raise ValueError('Git 标签须使用 v数字.数字.数字 格式')
    commit = git('rev-parse', '--verify', f'refs/tags/{tag}^{{commit}}').decode('ascii').strip()
    ids = git('ls-tree', '-d', '--name-only', '-z', f'{commit}:modules').decode('utf-8').split('\0')
    modules = []
    for module_id in sorted(filter(None, ids)):
        if not ID.fullmatch(module_id):
            raise ValueError(f'模块目录名无效：{module_id}')
        path = f'{commit}:modules/{module_id}'
        manifest = git('show', f'{path}/manifest.json')
        code = git('show', f'{path}/main.js')
        if len(manifest) > 64 << 10 or not 0 < len(code) <= 4 << 20:
            raise ValueError(f'{module_id}：manifest.json 或 main.js 大小不合要求')
        entry = json.loads(manifest)
        if (entry['id'] != module_id or not entry['name'].strip()
                or not VERSION.fullmatch(entry['version']) or entry['runtime'] != 'js'
                or type(entry['api']) is not int or entry['api'] not in (1, 2)
                or type(entry['adult']) is not bool or not isinstance(entry['description'], str)
                or ('category' in entry and entry['category'] not in CATEGORIES)):
            raise ValueError(f'{module_id}：模块清单字段无效')
        fields = ('id', 'name', 'version', 'description', 'api', 'adult', 'category')
        modules.append({
            **{key: entry[key] for key in fields if key in entry},
            'repo': SOURCE_REPO,
            'tag': tag,
            'sha256': {
                'manifest.json': hashlib.sha256(manifest).hexdigest(),
                'main.js': hashlib.sha256(code).hexdigest(),
            },
        })
    bundled = json.loads(git('show', f'{commit}:bundled.json'))
    if (not isinstance(bundled, list)
            or any(not isinstance(item, str) or item not in ids or not ID.fullmatch(item) for item in bundled)
            or len(set(bundled)) != len(bundled)):
        raise ValueError('bundled.json 必须列出已加入 modules/ 的模块 ID，每个只能出现一次')
    result = json.dumps({'format': 1, 'modules': modules}, ensure_ascii=False, indent=2) + '\n'
    if len(result.encode('utf-8')) > 1 << 20:
        raise ValueError('index.json 超过 1 MiB')
    return result


def main():
    parser = argparse.ArgumentParser(description='从站源仓库的 Git 标签生成拾幕在线索引')
    parser.add_argument('tag', help='已提交模块的 Git 标签，例如 v1.0.0')
    options = parser.parse_args()
    try:
        result = build_index(options.tag)
    except (ValueError, KeyError, TypeError, AttributeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f'生成索引失败：{error}\n')
    (ROOT / 'index.json').write_text(result, encoding='utf-8', newline='\n')


if __name__ == '__main__':
    main()
