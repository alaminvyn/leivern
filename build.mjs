import { copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename } from 'node:path';

const stage = new URL('./.dist-next/', import.meta.url);
const output = new URL('./dist/', import.meta.url);
const files = ['index.html','app.mjs','verify.mjs','styles.css','assets/mark.svg','assets/wordmark.svg','vendor/ethers.min.js','vendor/ETHERS-LICENSE.txt'];
for (const png of ['assets/mark.png','assets/wordmark.png']) {
  if ((await readdir(new URL('./assets/', import.meta.url))).includes(basename(png))) files.push(png);
}
await rm(stage, {force:true, recursive:true});
const manifest = [];
for (const file of files) {
  const target = new URL(file, stage);
  await mkdir(new URL('.', target), {recursive:true});
  await copyFile(new URL(file, import.meta.url), target);
  manifest.push(createHash('sha256').update(await readFile(target)).digest('hex') + '  ' + file);
}
await writeFile(new URL('SHA256SUMS.txt', stage), manifest.join('\n') + '\n');
await rm(output, {force:true, recursive:true});
await rename(stage, output);
console.log('Built ' + files.length + ' public assets and integrity manifest.');
