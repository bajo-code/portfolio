import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const catalog = new URL('../public/collections/collection.json', import.meta.url);
const frame = JSON.parse(readFileSync(catalog)).collections.find(item => item.kind === 'about-frame');
const folder = new URL(`${frame.id}/`, catalog);
assert.equal(new URL(frame.model, folder).href, new URL('frame.glb', folder).href);
const glb = readFileSync(new URL(frame.model, folder));
assert.equal(glb.toString('ascii', 0, 4), 'glTF');
const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
const portrait = json.materials.findIndex(material => material.name === 'Portrait');
assert.ok(json.meshes.some(mesh => mesh.primitives.some(p => p.material === portrait)));
const texture = json.materials[portrait].pbrMetallicRoughness.baseColorTexture.index;
assert.equal(json.images[json.textures[texture].source].mimeType, 'image/jpeg');
assert.equal(readFileSync(new URL(frame.avatar, folder)).toString('ascii', 4, 8), 'ftyp');
console.log('Frame GLB, embedded Portrait poster and MP4 resolve.');
