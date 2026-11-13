"""The Jobs Manager tools, served to one Hermes agent over MCP. The rules are in jobs_tools.py."""
import sys
sys.dont_write_bytecode = True  # first, so nothing below is cached inside the signed bundle
import packaged_env  # noqa: F401  (Hermes filters this process's environment; see that module)
import json
import jobs_tools

MAX_LINE = 120000
profile = sys.argv[1] if len(sys.argv) > 1 else ""


def call(name, arguments):
    if name == "jobs_manager_request_change":
        return jobs_tools.request_change(arguments, profile)
    if name == "jobs_manager_change_status":
        return jobs_tools.change_status(arguments, profile)
    if name == jobs_tools.POSTING_TOOL:
        return jobs_tools.fetch_posting(arguments, profile)
    return jobs_tools.read(name, arguments)


def handle(message):
    method, params = message.get("method"), message.get("params") or {}
    if method == "initialize":
        return {"protocolVersion": params.get("protocolVersion", "2024-11-05"),
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "scylax-jobs", "version": "1.0"}}
    if method == "ping":
        return {}
    if method == "tools/list":
        return {"tools": jobs_tools.tools(profile)}
    if method == "tools/call":
        try:
            output = json.dumps(call(params.get("name"), params.get("arguments") or {}), ensure_ascii=False)
            if len(output) > MAX_LINE:
                output = output[:MAX_LINE] + "\n[Result truncated at 120,000 characters]"
            return {"content": [{"type": "text", "text": output}], "isError": False}
        except jobs_tools.JobsError as error:
            return {"content": [{"type": "text", "text": str(error)}], "isError": True}
        except Exception as error:  # noqa: BLE001 - the agent gets a short reason, never a traceback
            return {"content": [{"type": "text", "text": f"Jobs Manager could not be read ({type(error).__name__})."}],
                    "isError": True}
    raise ValueError("Unsupported MCP method.")


if __name__ == "__main__" and sys.argv[1:2] == ["--run"]:
    # One change the agent made, run apart from the agent's session so it finishes on its own (see _start).
    jobs_tools.run_recorded(sys.argv[2] if len(sys.argv) > 2 else "")
elif __name__ == "__main__":
    for line in sys.stdin.buffer:
        if len(line) > MAX_LINE:
            continue
        try:
            message = json.loads(line)
            if not isinstance(message, dict) or message.get("id") is None:
                continue
            response = {"jsonrpc": "2.0", "id": message["id"]}
            try:
                response["result"] = handle(message)
            except ValueError as error:
                response["error"] = {"code": -32601, "message": str(error)}
            print(json.dumps(response), flush=True)
        except (ValueError, TypeError):
            continue
