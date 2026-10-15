"""Read-only real MCP handshake and Blender connection; no LLM/API calls."""
import asyncio
import json
import os
from pathlib import Path
from datetime import timedelta
from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

async def main():
    root = Path(os.environ.get('CINEMA_BLENDER_MCP_HOME', str(Path.home()/'.local/share/cinema-9d/blender-mcp/v1.0.3')))
    env = {key: os.environ[key] for key in ('PATH','HOME','BLENDER_MCP_HOST','BLENDER_MCP_PORT','BLENDER_PATH') if key in os.environ}
    env['BLENDER_MCP_HOST']='127.0.0.1'
    env['BLENDER_MCP_PORT']='9876'
    async with stdio_client(StdioServerParameters(command=str(root/'venv/bin/blender-mcp'),env=env)) as (read,write):
        async with ClientSession(read,write,read_timeout_seconds=timedelta(seconds=30)) as session:
            initialized=await session.initialize()
            tools=await session.list_tools()
            response=await session.call_tool('get_blendfile_summary_datablocks',{})
            data=response.structuredContent
            if data is None:
                texts=[x.text for x in response.content if x.type=='text']
                data=json.loads(texts[0]) if texts else {}
            failed=response.isError or data.get('status')=='error'
            print(json.dumps({'status':'FAIL' if failed else 'PASS','server':initialized.serverInfo.model_dump(),'tool_count':len(tools.tools),'tools':[x.name for x in tools.tools],'blender_connected':not failed,'blender_summary':data},indent=2))
            if failed:raise SystemExit(1)

asyncio.run(main())
