"""Record a Hermes run's exit result even if Jarvis restarts."""
import os
from pathlib import Path
import subprocess
import sys

exit_file = Path(sys.argv[1])
command = sys.argv[2:]
code = subprocess.call(command, cwd=os.getcwd())
exit_file.write_text(str(code))
sys.exit(code)
