"""Recheck a locally built APK against this checkout's keys and site."""

import sys

sys.dont_write_bytecode = True
from android_tools import OUTPUT, Tools, required, verify

if __name__ == "__main__":
    verify(Tools(), required(OUTPUT))
