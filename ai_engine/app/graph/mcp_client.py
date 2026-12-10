"""Client helper wrapping langchain.mcp.MCPAdapter for fixed graph steps."""

import json
from collections.abc import Awaitable, Callable
from typing import Any

from langchain.mcp import MCPAdapter
from langchain.mcp.adapter import MCPAdapterTarget

MCPErrorCallback = Callable[[str, str], Awaitable[None]]


def parse_mcp_tool_output(raw: Any) -> Any:
    """Decode MCPAdapter content block lists into structured Python objects."""
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str):
        try:
            return json.loads(raw)
        except json.JSONDecodeError:
            return raw
    if isinstance(raw, list):
        text_parts = [
            block["text"]
            for block in raw
            if isinstance(block, dict) and block.get("type") == "text" and "text" in block
        ]
        if len(text_parts) == 1:
            try:
                return json.loads(text_parts[0])
            except json.JSONDecodeError:
                return text_parts[0]
        if text_parts:
            return [parse_mcp_tool_output(part) for part in text_parts]
    return raw


async def invoke_mcp_tool(
    target: MCPAdapterTarget,
    tool_name: str,
    arguments: dict[str, Any],
) -> Any:
    """Connect via MCPAdapter, locate tool_name, invoke it, and parse JSON output."""
    try:
        async with MCPAdapter(target) as adapter:
            tools = await adapter.list_tools()
            matched = next(
                (t for t in tools if t.name == tool_name or t.name.endswith(f"_{tool_name}")),
                None,
            )
            if matched is None:
                raise ConnectionError(f"MCP tool '{tool_name}' not found on target")
            raw = await matched.ainvoke(arguments)
            parsed = parse_mcp_tool_output(raw)
            if isinstance(parsed, str) or not isinstance(parsed, (dict, list)):
                raise ConnectionError(
                    f"MCP tool '{tool_name}' returned error/invalid payload: {parsed}"
                )
            return parsed
    except ConnectionError:
        raise
    except Exception as exc:
        raise ConnectionError(f"MCP call '{tool_name}' failed: {type(exc).__name__}") from exc
