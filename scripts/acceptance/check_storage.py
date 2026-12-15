"""Read-only checks for the local DSH image store, models and datasets."""

import argparse
import ctypes
import errno
import json
import os
from pathlib import Path
import sys

DISK_TYPES = {'.qcow', '.qcow2', '.vmdk', '.vdi', '.vhd', '.vhdx', '.sparseimage',
              '.sparsebundle', '.vmwarevm', '.utm', '.ipsw', '.iso', '.dmg', '.img'}
SHORTCUT_TYPES = {'.alias', '.lnk', '.url', '.webloc', '.inetloc', '.fileloc'}


def finder_alias(path):
    """Check the Finder alias bit without resolving or opening the target."""
    if sys.platform != 'darwin':
        return False
    info = ctypes.create_string_buffer(32)
    length = getxattr(os.fsencode(path), b'com.apple.FinderInfo', info, len(info), 0, 1)
    if length < 0:
        error = ctypes.get_errno()
        if error == getattr(errno, 'ENOATTR', 93):
            return False
        raise OSError(error, os.strerror(error), path)
    return info.raw[:4] == b'alis' or bool(info.raw[8] & 0x80)


if sys.platform == 'darwin':
    getxattr = ctypes.CDLL(None, use_errno=True).getxattr
    getxattr.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_void_p,
                         ctypes.c_size_t, ctypes.c_uint32, ctypes.c_int]
    getxattr.restype = ctypes.c_ssize_t


def require(condition, message):
    if not condition:
        raise ValueError(message)


def direct(path):
    require(path.resolve(strict=True) == path, f'Path redirects elsewhere: {path}')


def scan_entry(entry):
    require(not entry.is_symlink(), f'Symbolic link in library: {entry.path}')
    suffix = os.path.splitext(entry.name)[1].casefold()
    require(suffix not in DISK_TYPES and entry.name.casefold() != 'docker.raw',
            f'Virtual disk in library: {entry.path}')
    if entry.is_dir(follow_symlinks=False):
        with os.scandir(entry.path) as directory:
            return sum(scan_entry(child) for child in directory)
    require(entry.is_file(follow_symlinks=False), f'Unexpected entry: {entry.path}')
    require(suffix not in SHORTCUT_TYPES and not finder_alias(entry.path),
            f'Shortcut in library: {entry.path}')
    return 1


def check_library(library):
    direct(library)
    expected = {'models', 'datasets'}
    counts = {}
    with os.scandir(library) as directory:
        for entry in directory:
            files = scan_entry(entry)
            if entry.name in expected:
                require(entry.is_dir(follow_symlinks=False), f'Expected directory: {entry.path}')
                counts[entry.name] = files
    require(counts.keys() == expected, f'Missing library directories: {sorted(expected - counts.keys())}')
    return counts


def relative(value):
    require(isinstance(value, str) and Path(value).parts and not Path(value).is_absolute()
            and '..' not in Path(value).parts, 'Invalid relative path in registry')
    return Path(value)


def registry(project, store, allowed, platforms=None):
    direct(store)
    registry_file = store / 'Path-map.json'
    direct(registry_file)
    data = json.loads(registry_file.read_text(encoding='utf-8'))
    require(data['source_root'] == str(project), f'Wrong project in {registry_file}')
    if platforms is not None:
        require(data['root'] == str(store) and store / relative(data['platforms']) == platforms,
                f'Wrong image location in {registry_file}')
    sources = set()
    records = data['links'] if platforms is not None else data['paths']
    for row in records:
        source = project / relative(row['source'])
        destination = relative(row['destination'])
        require(destination.parts[0] in allowed, f'Wrong storage type: {destination}')
        require(source not in sources, f'Duplicate entry: {source}')
        sources.add(source)
        target = store / destination
        direct(target)
        if platforms is None:
            require(not source.is_symlink(), f'Dataset shortcut still present: {source}')
            require(target.is_file() or target.is_dir(), f'Invalid dataset entry: {target}')
            continue
        direct(source.parent)
        require(source.is_symlink() and Path(os.path.abspath(source.parent / os.readlink(source))) == target
                and source.resolve(strict=True) == target, f'Expected direct link: {source} -> {target}')
    require(sources, f'Empty registry: {registry_file}')
    return sources


def check(code, project):
    library = code / 'algorithm_library'
    datasets = library / 'datasets'
    images = code / 'images/dsh-plugin'
    dsh = datasets / 'dsh-plugin'
    platforms = images / 'unified-acceptance/dsh-super-code'
    direct(project)
    direct(platforms)
    require(not (code / 'model').is_symlink(), 'Old algorithm library shortcut still present')
    counts = check_library(library)
    for item in ('images', 'unified-acceptance', 'acceptance-cache'):
        require(not os.path.lexists(dsh / item), f'Old image location still present: {dsh / item}')
    image_links = registry(project, images, {'unified-acceptance', 'history'}, platforms)
    data_paths = registry(project, dsh, {'archives', 'evaluation'})
    require(not image_links.intersection(data_paths), 'A path belongs to both registries')
    # The old Dev selection used a second link outside the dataset registry.
    selection = project / 'dsh-super-code/.development/swebench-dev-selection/current.json'
    require(not selection.is_symlink(), f'Dataset shortcut still present: {selection}')
    entry = project / 'source/unified-acceptance/dsh-super-code'
    require(entry / 'resources/platforms' in image_links and
            (entry / 'resources/platforms').resolve(strict=True) == platforms,
            'Wrong unified acceptance directory')
    cache = platforms / 'cache'
    direct(cache)
    config_path = entry / 'acceptance/Resources.json'
    direct(config_path)
    config = json.loads(config_path.read_text(encoding='utf-8'))
    require(config['cache'] == str(cache), 'Check the acceptance cache path')
    docker_path = platforms / 'linux/Docker.json'
    direct(docker_path)
    docker = json.loads(docker_path.read_text(encoding='utf-8'))
    mounts = [row['source'] for row in docker['mounts'] if row['target'] == '/installed-profiles']
    direct(cache / 'installed-profiles')
    require(mounts == [str(cache / 'installed-profiles')], 'Check the Linux profile mount')
    return {'files': counts, 'imageLinks': len(image_links), 'datasetPaths': len(data_paths),
            'platforms': str(platforms)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--code', type=Path, default=Path.home() / 'Code')
    parser.add_argument('--project', type=Path, default=Path(__file__).resolve().parents[3])
    args = parser.parse_args()
    try:
        details = check(args.code.absolute(), args.project.absolute())
    except (OSError, KeyError, ValueError, TypeError, RuntimeError) as error:
        parser.exit(1, f'Storage check failed: {error}\n')
    print(json.dumps(details, ensure_ascii=False, indent=2))


if __name__ == '__main__':
    main()
