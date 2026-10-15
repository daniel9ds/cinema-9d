import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { access } from 'node:fs/promises';

const mode=process.argv[2];
const root=process.env.CINEMA_BLENDER_MCP_HOME ?? path.join(os.homedir(),'.local/share/cinema-9d/blender-mcp/v1.0.3');
const blender=process.env.CINEMA9D_BLENDER ?? (process.platform==='darwin'?'/Applications/Blender.app/Contents/MacOS/Blender':'blender');
let command,args;
if(mode==='serve') {
 command=blender;
 args=['--background','--factory-startup','--addons','bl_ext.user_default.mcp','--online-mode','--command','blender_mcp','--host','127.0.0.1','--port','9876'];
} else if(mode==='check') {
 command=path.join(root,'venv/bin/python');
 await access(command);
 args=[fileURLToPath(new URL('./blender-mcp-check.py',import.meta.url))];
} else throw Error('Use serve ou check.');
const child=spawn(command,args,{stdio:'inherit',shell:false,env:{...process.env,CINEMA_BLENDER_MCP_HOME:root,BLENDER_MCP_HOST:'127.0.0.1',BLENDER_MCP_PORT:'9876',BLENDER_PATH:blender}});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
child.on('exit',code=>{process.exitCode=code??1;});
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>child.kill(signal));
