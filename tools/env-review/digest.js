const fs=require('fs'),path=require('path');
const D=process.argv[2];
const rd=f=>{try{return JSON.parse(fs.readFileSync(path.join(D,'json',f),'utf8').replace(/^\uFEFF/,''))}catch(e){return null}};
const arr=x=>x==null?[]:Array.isArray(x)?x:[x];
const pick=(o,ks)=>{const r={};ks.forEach(k=>{if(o[k]!==undefined&&o[k]!==null&&o[k]!=='')r[k]=o[k]});return r};
const files=fs.readdirSync(path.join(D,'json'));
const which=process.argv[3];
if(!which){console.log(files.join('\n'));process.exit()}
const d=arr(rd(which));
console.log(d.length,'items; keys of first:',d[0]&&Object.keys(d[0]).join(','));
const ks=process.argv[4]?process.argv[4].split(','):null;
d.slice(0,+process.argv[5]||200).forEach(o=>console.log(JSON.stringify(ks?pick(o,ks):o).slice(0,+process.argv[6]||600)));
