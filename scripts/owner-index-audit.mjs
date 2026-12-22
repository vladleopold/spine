#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import { auditOwnerIndexShards } from '../lib/owner-index-audit.mjs';

const paths = process.argv.slice(2);
if (paths.length === 0) {
  console.error('Usage: node scripts/owner-index-audit.mjs <index-shard.json> [more-shards.json ...]');
  process.exitCode = 2;
} else {
  try {
    const shards = paths.map((path) => {
      const content = readFileSync(path, 'utf8');
      const entries = JSON.parse(content);
      if (!Array.isArray(entries)) throw new TypeError('index root must be an array');
      return { name: path, entries };
    });
    const report = auditOwnerIndexShards(shards);
    console.log(JSON.stringify(report, null, 2));
  } catch (error) {
    console.error('Owner index audit failed:', error instanceof Error ? error.message : 'invalid input');
    process.exitCode = 1;
  }
}
