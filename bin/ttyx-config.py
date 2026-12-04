#!/usr/bin/env python3
import json
import re
import shlex
import sys

def array_or_empty(value, name):
    if value is None:
        return []
    if isinstance(value, list):
        return value
    raise ValueError(f"{name} must be an array")

def shell_script(config_path, extra_args):
    with open(config_path, encoding="utf-8") as config_file:
        config = json.load(config_file)

    if not isinstance(config, dict):
        raise ValueError("config must be an object")

    env = array_or_empty(config.get("env"), "env")
    args = array_or_empty(config.get("args"), "args")
    engines = config.get("engines")

    engine_args = ["--engines-config", config_path] if not config.get('engines') is None else []
    lsp_args = ["--lsp-config", config_path] if not config.get('lsp') is None else []

    exports = []
    for entry in env:
        if not isinstance(entry, str):
            raise ValueError("env entries must be KEY=value strings")
        key, separator, value = entry.partition("=")
        if not separator or re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", key) is None:
            raise ValueError("env entries must be KEY=value strings")
        exports.append(f"export {key}={shlex.quote(value)}")

    if any(not isinstance(argument, str) for argument in args):
        raise ValueError("args entries must be strings")

    command_args = list(extra_args) + engine_args + lsp_args + args
    exports.append("set -- " + " ".join(shlex.quote(argument) for argument in command_args))
    return "\n".join(exports)


def main():
    if len(sys.argv) < 2:
        print(f"usage: {sys.argv[0]} CONFIG.json [ARGS...]", file=sys.stderr)
        return 2

    try:
        print(shell_script(sys.argv[1], sys.argv[2:]))
    except (OSError, ValueError, json.JSONDecodeError) as error:
        print(f"ttyx-config: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())