// 统计 wire log 的事件分布与最近记录。
import { readFileSync } from 'node:fs';

const path = process.argv[2] ?? 'C:\\Users\\罗雨\\.dsh\\.workbuddy-wire.log';
const lines = readFileSync(path, 'utf8').trim().split('\n');
const events = {};
const rows = [];
for (const line of lines) {
  let j;
  try {
    j = JSON.parse(line);
  } catch {
    continue;
  }
  if (!j || typeof j !== 'object') continue;
  events[j.event] = (events[j.event] ?? 0) + 1;
  rows.push(j);
}
console.log('总行数:', lines.length, ' 可解析:', rows.length);
console.log('事件统计:', JSON.stringify(events));

const rej = rows.filter((r) => r.event === 'rejected');
console.log('\nrejected 共', rej.length, '条，最后 5 条：');
for (const r of rej.slice(-5)) console.log('  ', r.at, r.region, r.model, `bytes=${r.bytes}`);

const req = rows.filter((r) => r.event === 'request');
console.log('\nrequest 共', req.length, '条，最后 6 条：');
for (const r of req.slice(-6)) {
  console.log('  ', r.at, r.region, r.model, `tools=${r.toolCount}`, `bytes=${r.bytes}`, `domain=${r.domain}`);
}

const byRegion = {};
for (const r of req) byRegion[r.region] = (byRegion[r.region] ?? 0) + 1;
console.log('\nrequest 按 region:', JSON.stringify(byRegion));
