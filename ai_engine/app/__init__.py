"""AI Interview Engine package."""

import logging

# Prevent aiosqlite DEBUG logs from leaking bound SQL parameters (candidate transcripts).
logging.getLogger("aiosqlite").setLevel(logging.WARNING)
