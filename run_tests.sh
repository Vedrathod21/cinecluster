#!/usr/bin/env bash
# Runs the full suite (35 tests) with only the Python standard library test runner.
set -e
cd "$(dirname "$0")"
python3 -W error::ResourceWarning -m unittest discover -s tests -t . -v
