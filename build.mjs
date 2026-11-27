import {build,context} from 'esbuild';
import {builtinModules} from 'node:module';
import {mkdir,copyFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
const options={entryPoints:['main.ts'],outfile:'main.js',bundle:true,format:'cjs',platform:'browser',target:'es2022',external:['obsidian','electron','@codemirror/*','@lezer/*',...builtinModules]};
if(process.argv.includes('--watch')){const ctx=await context(options);await ctx.watch()}else{
 await build(options);
 const dir='release/boardflow-kanban';
 await mkdir(dir,{recursive:true});
 for(const name of ['main.js','manifest.json','styles.css']) await copyFile(name,dir+'/'+name);
 execFileSync('zip',['-q','../boardflow-kanban.zip','main.js','manifest.json','styles.css'],{cwd:dir});
}
